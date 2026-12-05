package com.notemind.note.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.note.dto.CreateNoteRequest;
import com.notemind.note.dto.MoveNoteRequest;
import com.notemind.note.dto.UpdateNoteRequest;
import com.notemind.note.entity.Note;
import com.notemind.note.entity.NoteFolder;
import com.notemind.note.entity.NoteLink;
import com.notemind.note.entity.NoteNotebook;
import com.notemind.note.mapper.NoteFolderMapper;
import com.notemind.note.mapper.NoteLinkMapper;
import com.notemind.note.mapper.NoteMapper;
import com.notemind.note.mapper.NoteNotebookMapper;
import com.notemind.note.service.NoteLinkResolver;
import com.notemind.note.service.NoteService;
import com.notemind.note.vo.NoteLinkImpactVO;
import com.notemind.note.vo.NoteLinkVO;
import com.notemind.note.vo.NoteListItemVO;
import com.notemind.note.vo.NoteVO;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class NoteServiceImpl implements NoteService {

    private static final Pattern CJK = Pattern.compile("[\\u4e00-\\u9fff]");
    private static final Pattern LATIN_WORD = Pattern.compile("[A-Za-z0-9_]+");
    private static final Pattern WIKILINK = Pattern.compile("\\[\\[([^\\[\\]]+)\\]]");
    private static final int MAX_LINKS = 200;
    private static final String DEFAULT_TITLE = "无标题笔记";

    private final NoteMapper noteMapper;
    private final NoteNotebookMapper notebookMapper;
    private final NoteFolderMapper folderMapper;
    private final NoteLinkMapper noteLinkMapper;
    private final NoteLinkResolver linkResolver;

    @Override
    public List<NoteListItemVO> list(Long userId, Long notebookId, Long folderId, String keyword) {
        return noteMapper.selectListItems(userId, notebookId, folderId, keyword);
    }

    @Override
    public List<NoteListItemVO> recent(Long userId, int limit) {
        return noteMapper.selectRecent(userId, Math.max(1, Math.min(limit, 50)));
    }

    @Override
    public NoteVO get(Long userId, Long id) {
        return toVO(requireOwned(userId, id));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public NoteVO create(Long userId, CreateNoteRequest request) {
        requireNotebook(userId, request.getNotebookId());
        if (request.getFolderId() != null) {
            requireFolder(userId, request.getFolderId(), request.getNotebookId());
        }

        String title = StringUtils.hasText(request.getTitle()) ? request.getTitle().trim() : DEFAULT_TITLE;
        validateTitle(title);
        requireTitleAvailable(userId, request.getNotebookId(), request.getFolderId(), title, null);

        Note note = new Note();
        note.setUserId(userId);
        note.setNotebookId(request.getNotebookId());
        note.setFolderId(request.getFolderId());
        note.setTitle(title);
        note.setContentMd(request.getContentMd() == null ? "" : request.getContentMd());
        note.setWordCount(countWords(note.getContentMd()));
        note.setPinned(false);
        guardDuplicate(() -> noteMapper.insert(note));
        rebuildLinks(note, linkResolver.buildIndex(userId, note.getNotebookId()));
        return toVO(note);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public NoteVO update(Long userId, Long id, UpdateNoteRequest request) {
        Note note = requireOwned(userId, id);
        boolean changed = false;
        boolean contentChanged = false;
        boolean titleChanged = false;

        if (request.getTitle() != null) {
            String title = request.getTitle().trim();
            validateTitle(title);
            if (!title.equals(note.getTitle())) {
                requireTitleAvailable(userId, note.getNotebookId(), note.getFolderId(), title, id);
                note.setTitle(title);
                titleChanged = true;
                changed = true;
            }
        }
        if (request.getContentMd() != null && !request.getContentMd().equals(note.getContentMd())) {
            note.setContentMd(request.getContentMd());
            note.setWordCount(countWords(request.getContentMd()));
            contentChanged = true;
            changed = true;
        }
        if (request.getPinned() != null && !request.getPinned().equals(note.getPinned())) {
            note.setPinned(request.getPinned());
            changed = true;
        }
        // 内容与标题都没变时不刷新 updated_at，避免「点开笔记就算编辑」
        if (!changed) {
            return toVO(note);
        }

        boolean updateLinks = Boolean.TRUE.equals(request.getUpdateLinks()) && titleChanged;
        NoteLinkResolver.LinkIndex oldIndex = null;
        List<Note> inboundSources = List.of();
        if (updateLinks) {
            oldIndex = linkResolver.buildIndex(userId, note.getNotebookId());
            inboundSources = collectInboundSources(userId, id, oldIndex);
        }

        note.setUpdatedAt(OffsetDateTime.now());
        guardDuplicate(() -> noteMapper.updateById(note));

        NoteLinkResolver.LinkIndex newIndex = null;
        if (updateLinks || contentChanged) {
            newIndex = linkResolver.buildIndex(userId, note.getNotebookId());
        }
        if (updateLinks) {
            String linkText = newIndex.linkText(id, note.getTitle(), note.getFolderId());
            rewriteSources(oldIndex, newIndex, inboundSources, id, linkText);
        }
        if (contentChanged) {
            rebuildLinks(note, newIndex);
        }
        return toVO(note);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void delete(Long userId, Long id) {
        int affected = noteMapper.delete(new LambdaQueryWrapper<Note>()
                .eq(Note::getId, id)
                .eq(Note::getUserId, userId));
        if (affected == 0) {
            throw new BusinessException(ErrorCode.NOTE_NOT_FOUND);
        }
        // note_link 是派生数据，硬删；两端任一指向该笔记都要清理
        noteLinkMapper.delete(new LambdaQueryWrapper<NoteLink>()
                .eq(NoteLink::getUserId, userId)
                .and(wrapper -> wrapper
                        .eq(NoteLink::getSourceNoteId, id)
                        .or()
                        .eq(NoteLink::getTargetNoteId, id)));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public NoteVO move(Long userId, Long id, MoveNoteRequest request) {
        Note note = requireOwned(userId, id);
        requireNotebook(userId, request.getNotebookId());
        if (request.getFolderId() != null) {
            requireFolder(userId, request.getFolderId(), request.getNotebookId());
        }

        boolean notebookChanged = !request.getNotebookId().equals(note.getNotebookId());
        boolean folderChanged = !Objects.equals(request.getFolderId(), note.getFolderId());
        if (!notebookChanged && !folderChanged) {
            return toVO(note);
        }
        requireTitleAvailable(userId, request.getNotebookId(), request.getFolderId(), note.getTitle(), id);

        // 链接只在本笔记本内解析，跨笔记本移动时无法改写旧笔记本里的链接
        boolean updateLinks = Boolean.TRUE.equals(request.getUpdateLinks()) && !notebookChanged;
        NoteLinkResolver.LinkIndex oldIndex = null;
        List<Note> inboundSources = List.of();
        if (updateLinks) {
            oldIndex = linkResolver.buildIndex(userId, note.getNotebookId());
            inboundSources = collectInboundSources(userId, id, oldIndex);
        }

        guardDuplicate(() -> noteMapper.update(null, new LambdaUpdateWrapper<Note>()
                .eq(Note::getId, id)
                .eq(Note::getUserId, userId)
                .set(Note::getNotebookId, request.getNotebookId())
                .set(Note::getFolderId, request.getFolderId())
                .set(Note::getUpdatedAt, OffsetDateTime.now())));
        Note updated = noteMapper.selectById(id);
        if (updated == null) {
            throw new BusinessException(ErrorCode.NOTE_NOT_FOUND);
        }

        NoteLinkResolver.LinkIndex newIndex = linkResolver.buildIndex(userId, updated.getNotebookId());
        if (updateLinks) {
            String linkText = newIndex.linkText(id, updated.getTitle(), updated.getFolderId());
            rewriteSources(oldIndex, newIndex, inboundSources, id, linkText);
        }
        if (notebookChanged) {
            noteLinkMapper.delete(new LambdaQueryWrapper<NoteLink>()
                    .eq(NoteLink::getUserId, userId)
                    .eq(NoteLink::getTargetNoteId, id));
        }
        // 链接只在本笔记本内解析，换笔记本后需要按新范围重建
        rebuildLinks(updated, newIndex);
        return toVO(updated);
    }

    @Override
    public List<NoteLinkVO> links(Long userId, Long noteId) {
        requireOwned(userId, noteId);
        return noteLinkMapper.selectOutgoing(userId, noteId);
    }

    @Override
    public List<NoteLinkVO> backlinks(Long userId, Long noteId) {
        requireOwned(userId, noteId);
        return noteLinkMapper.selectBacklinks(userId, noteId);
    }

    @Override
    public NoteLinkImpactVO linkImpact(Long userId, Long noteId) {
        Note target = requireOwned(userId, noteId);
        NoteLinkResolver.LinkIndex index = linkResolver.buildIndex(userId, target.getNotebookId());
        List<Note> sources = collectInboundSources(userId, noteId, index);

        int linkCount = 0;
        List<Long> sourceIds = new ArrayList<>(sources.size());
        for (Note source : sources) {
            int count = countOccurrences(source.getContentMd(), noteId, index, source.getId());
            if (count > 0) {
                linkCount += count;
                sourceIds.add(source.getId());
            }
        }

        NoteLinkImpactVO vo = new NoteLinkImpactVO();
        vo.setSourceCount(sourceIds.size());
        vo.setLinkCount(linkCount);
        vo.setSourceNoteIds(sourceIds);
        return vo;
    }

    /**
     * 按正文重建出链。带路径的 {@code [[文件夹/标题]]} 按路径命中，
     * 只有标题的 {@code [[标题]]} 在笔记本内按标题命中；重名时全部建链。
     */
    private void rebuildLinks(Note note) {
        rebuildLinks(note, linkResolver.buildIndex(note.getUserId(), note.getNotebookId()));
    }

    private void rebuildLinks(Note note, NoteLinkResolver.LinkIndex index) {
        noteLinkMapper.delete(new LambdaQueryWrapper<NoteLink>()
                .eq(NoteLink::getUserId, note.getUserId())
                .eq(NoteLink::getSourceNoteId, note.getId()));

        String content = note.getContentMd();
        if (!StringUtils.hasText(content)) {
            return;
        }

        Set<Long> targetIds = new LinkedHashSet<>();
        Matcher matcher = WIKILINK.matcher(content);
        while (matcher.find() && targetIds.size() < MAX_LINKS) {
            targetIds.addAll(index.resolve(matcher.group(1), note.getId()));
        }
        for (Long targetId : targetIds) {
            NoteLink link = new NoteLink();
            link.setUserId(note.getUserId());
            link.setSourceNoteId(note.getId());
            link.setTargetNoteId(targetId);
            link.setLinkType("wikilink");
            noteLinkMapper.insert(link);
        }
    }

    private List<Note> collectInboundSources(Long userId, Long targetNoteId, NoteLinkResolver.LinkIndex index) {
        List<NoteLink> links = noteLinkMapper.selectList(new LambdaQueryWrapper<NoteLink>()
                .eq(NoteLink::getUserId, userId)
                .eq(NoteLink::getTargetNoteId, targetNoteId));
        List<Note> sources = new ArrayList<>(links.size());
        for (NoteLink link : links) {
            Note source = noteMapper.selectById(link.getSourceNoteId());
            if (source == null) {
                continue;
            }
            if (countOccurrences(source.getContentMd(), targetNoteId, index, source.getId()) > 0) {
                sources.add(source);
            }
        }
        return sources;
    }

    private int countOccurrences(String content, Long targetNoteId,
                                 NoteLinkResolver.LinkIndex index, Long sourceNoteId) {
        if (!StringUtils.hasText(content)) {
            return 0;
        }
        Matcher matcher = WIKILINK.matcher(content);
        int count = 0;
        while (matcher.find()) {
            if (index.resolve(matcher.group(1), sourceNoteId).contains(targetNoteId)) {
                count++;
            }
        }
        return count;
    }

    /** 把源文档里指向目标的旧链接替换成新链接文本，并重建源文档的出链 */
    private void rewriteSources(NoteLinkResolver.LinkIndex oldIndex,
                                NoteLinkResolver.LinkIndex newIndex,
                                List<Note> sources, Long targetNoteId, String linkText) {
        for (Note source : sources) {
            String rewritten = WIKILINK.matcher(source.getContentMd()).replaceAll(match -> {
                boolean linked = oldIndex.resolve(match.group(1), source.getId()).contains(targetNoteId);
                return Matcher.quoteReplacement(linked ? "[[" + linkText + "]]" : match.group(0));
            });
            if (rewritten.equals(source.getContentMd())) {
                continue;
            }
            source.setContentMd(rewritten);
            source.setWordCount(countWords(rewritten));
            source.setUpdatedAt(OffsetDateTime.now());
            noteMapper.updateById(source);
            rebuildLinks(source, newIndex);
        }
    }

    /** 唯一索引是最后一道防线：并发下前置查重可能同时通过，把冲突翻译成业务错误 */
    private void guardDuplicate(Runnable action) {
        try {
            action.run();
        } catch (DuplicateKeyException e) {
            throw new BusinessException(ErrorCode.NOTE_TITLE_EXISTS);
        }
    }

    private Note requireOwned(Long userId, Long id) {
        Note note = noteMapper.selectOne(new LambdaQueryWrapper<Note>()
                .eq(Note::getId, id)
                .eq(Note::getUserId, userId));
        if (note == null) {
            throw new BusinessException(ErrorCode.NOTE_NOT_FOUND);
        }
        return note;
    }

    private void requireNotebook(Long userId, Long notebookId) {
        Long count = notebookMapper.selectCount(new LambdaQueryWrapper<NoteNotebook>()
                .eq(NoteNotebook::getId, notebookId)
                .eq(NoteNotebook::getUserId, userId));
        if (count == 0) {
            throw new BusinessException(ErrorCode.NOTEBOOK_NOT_FOUND);
        }
    }

    private void requireFolder(Long userId, Long folderId, Long notebookId) {
        Long count = folderMapper.selectCount(new LambdaQueryWrapper<NoteFolder>()
                .eq(NoteFolder::getId, folderId)
                .eq(NoteFolder::getUserId, userId)
                .eq(NoteFolder::getNotebookId, notebookId));
        if (count == 0) {
            throw new BusinessException(ErrorCode.FOLDER_NOT_FOUND);
        }
    }

    /** 同一父级（同一文件夹或同在根目录）下不允许重名 */
    private void requireTitleAvailable(Long userId, Long notebookId, Long folderId,
                                       String title, Long excludeId) {
        LambdaQueryWrapper<Note> query = new LambdaQueryWrapper<Note>()
                .eq(Note::getUserId, userId)
                .eq(Note::getNotebookId, notebookId)
                .eq(Note::getTitle, title);
        if (folderId == null) {
            query.isNull(Note::getFolderId);
        } else {
            query.eq(Note::getFolderId, folderId);
        }
        if (excludeId != null) {
            query.ne(Note::getId, excludeId);
        }
        Long count = noteMapper.selectCount(query);
        if (count != null && count > 0) {
            throw new BusinessException(ErrorCode.NOTE_TITLE_EXISTS);
        }
    }

    /** `/` 是双链的路径分隔符，标题里出现会让路径无法拆分 */
    private void validateTitle(String title) {
        if (!StringUtils.hasText(title)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "标题不能为空");
        }
        if (title.contains("/")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "标题不能包含 /");
        }
    }

    /** 与前端 `Notebook.vue` 的统计口径一致：每个汉字算一个词，连续的字母数字算一个词。 */
    private int countWords(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        int cjk = 0;
        Matcher cjkMatcher = CJK.matcher(text);
        while (cjkMatcher.find()) {
            cjk++;
        }
        int latin = 0;
        Matcher wordMatcher = LATIN_WORD.matcher(CJK.matcher(text).replaceAll(" "));
        while (wordMatcher.find()) {
            latin++;
        }
        return cjk + latin;
    }

    private NoteVO toVO(Note note) {
        NoteVO vo = new NoteVO();
        vo.setId(note.getId());
        vo.setUserId(note.getUserId());
        vo.setNotebookId(note.getNotebookId());
        vo.setFolderId(note.getFolderId());
        vo.setTitle(note.getTitle());
        vo.setContentMd(note.getContentMd());
        vo.setWordCount(note.getWordCount());
        vo.setPinned(note.getPinned());
        vo.setCreatedAt(note.getCreatedAt());
        vo.setUpdatedAt(note.getUpdatedAt());
        return vo;
    }
}
