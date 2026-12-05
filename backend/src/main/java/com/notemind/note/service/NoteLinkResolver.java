package com.notemind.note.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.notemind.note.entity.Note;
import com.notemind.note.entity.NoteFolder;
import com.notemind.note.mapper.NoteFolderMapper;
import com.notemind.note.mapper.NoteMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 把 {@code [[目标]]} 解析成笔记 id。
 *
 * <p>解析范围是同一笔记本：带 {@code /} 时按相对根目录的文件夹路径找，
 * 不带 {@code /} 时按标题找。标题重名时全部命中，由调用方决定是否用路径消歧。
 */
@Component
@RequiredArgsConstructor
public class NoteLinkResolver {

    private final NoteFolderMapper folderMapper;
    private final NoteMapper noteMapper;

    public LinkIndex buildIndex(Long userId, Long notebookId) {
        List<NoteFolder> folders = folderMapper.selectList(new LambdaQueryWrapper<NoteFolder>()
                .eq(NoteFolder::getUserId, userId)
                .eq(NoteFolder::getNotebookId, notebookId));
        Map<Long, NoteFolder> folderById = new HashMap<>();
        for (NoteFolder folder : folders) {
            folderById.put(folder.getId(), folder);
        }

        Map<Long, String> folderPathById = new HashMap<>();
        Map<String, Long> folderIdByPath = new HashMap<>();
        for (NoteFolder folder : folders) {
            String path = folderPath(folder, folderById);
            folderPathById.put(folder.getId(), path);
            folderIdByPath.put(path, folder.getId());
        }

        List<Note> notes = noteMapper.selectList(new LambdaQueryWrapper<Note>()
                .select(Note::getId, Note::getFolderId, Note::getTitle)
                .eq(Note::getUserId, userId)
                .eq(Note::getNotebookId, notebookId));
        return new LinkIndex(folderPathById, folderIdByPath, notes);
    }

    private String folderPath(NoteFolder folder, Map<Long, NoteFolder> folderById) {
        Deque<String> names = new ArrayDeque<>();
        NoteFolder cursor = folder;
        int guard = 0;
        while (cursor != null && guard++ < 64) {
            names.addFirst(cursor.getName());
            cursor = cursor.getParentId() == null ? null : folderById.get(cursor.getParentId());
        }
        return String.join("/", names);
    }

    /** 一次解析用的不可变索引；同一笔记本内多次解析应复用一个实例 */
    public static final class LinkIndex {

        private final Map<Long, String> folderPathById;
        private final Map<String, Long> folderIdByPath;
        private final Map<String, List<Note>> notesByTitle = new HashMap<>();
        private final Map<String, List<Note>> notesByFolderAndTitle = new HashMap<>();

        LinkIndex(Map<Long, String> folderPathById, Map<String, Long> folderIdByPath, List<Note> notes) {
            this.folderPathById = folderPathById;
            this.folderIdByPath = folderIdByPath;
            for (Note note : notes) {
                notesByTitle.computeIfAbsent(note.getTitle(), key -> new ArrayList<>()).add(note);
                notesByFolderAndTitle
                        .computeIfAbsent(folderKey(note.getFolderId(), note.getTitle()), key -> new ArrayList<>())
                        .add(note);
            }
        }

        /**
         * @param sourceNoteId 来源笔记；解析时排除自身，避免自链接
         * @return 命中的笔记 id，按标题重名时可能多个
         */
        public List<Long> resolve(String rawTarget, Long sourceNoteId) {
            if (!StringUtils.hasText(rawTarget)) {
                return List.of();
            }
            String raw = rawTarget.trim();
            // 前导 / 表示只找根目录下的笔记；根目录没有文件夹名可用于消歧
            boolean rootOnly = raw.startsWith("/");
            String target = raw.replaceAll("^/+|/+$", "");
            if (target.isEmpty()) {
                return List.of();
            }

            List<Note> candidates;
            if (rootOnly) {
                candidates = notesByFolderAndTitle.get(folderKey(null, target));
            } else {
                int slash = target.lastIndexOf('/');
                if (slash >= 0) {
                    Long folderId = folderIdByPath.get(target.substring(0, slash));
                    if (folderId == null) {
                        return List.of();
                    }
                    candidates = notesByFolderAndTitle.get(folderKey(folderId, target.substring(slash + 1)));
                } else {
                    candidates = notesByTitle.get(target);
                }
            }
            if (candidates == null) {
                return List.of();
            }

            List<Long> result = new ArrayList<>(candidates.size());
            for (Note note : candidates) {
                if (!note.getId().equals(sourceNoteId)) {
                    result.add(note.getId());
                }
            }
            return result;
        }

        /** 标题在全笔记本内是否只对应这一篇（排除自身） */
        public boolean isTitleUnique(String title, Long noteId) {
            List<Note> notes = notesByTitle.get(title);
            if (notes == null) {
                return true;
            }
            for (Note note : notes) {
                if (!note.getId().equals(noteId)) {
                    return false;
                }
            }
            return true;
        }

        /** 目标改动后应写进源文档的链接文本：唯一时用标题，重名时带路径；根目录重名用前导 / */
        public String linkText(Long noteId, String title, Long folderId) {
            if (isTitleUnique(title, noteId)) {
                return title;
            }
            String folderPath = folderId == null ? null : folderPathById.get(folderId);
            if (folderPath == null || folderPath.isEmpty()) {
                return "/" + title;
            }
            return folderPath + "/" + title;
        }

        public String folderPath(Long folderId) {
            return folderId == null ? null : folderPathById.get(folderId);
        }

        private static String folderKey(Long folderId, String title) {
            return (folderId == null ? "0" : folderId) + "\u0000" + title;
        }
    }
}
