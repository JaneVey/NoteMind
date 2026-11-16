package com.notemind.ai.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.notemind.ai.model.ChatContext;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.note.entity.Note;
import com.notemind.note.entity.NoteNotebook;
import com.notemind.note.mapper.NoteMapper;
import com.notemind.note.mapper.NoteNotebookMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;

/**
 * 组装本轮系统提示。
 *
 * <p>优先级：选中块 → 当前笔记 → 笔记本。选中块或笔记作为主要上下文，
 * 笔记本作为次级上下文一并注入；两者都没有时只做通用回答。
 */
@Component
@RequiredArgsConstructor
public class ChatContextBuilder {

    private static final String BASE_PROMPT = """
            你是 NoteMind 的 AI 助手，帮助用户理解、整理和写作笔记内容。
            回答要准确、简洁；需要分点时使用 Markdown。
            """;

    private static final String NO_CONTEXT_HINT = """
            本次没有提供笔记内容，请基于通用知识回答；不确定的地方要明确说明。
            """;

    private static final int MAX_PRIMARY_CHARS = 20_000;
    private static final int MAX_NOTEBOOK_CHARS = 10_000;
    private static final int MAX_NOTEBOOK_NOTES = 20;
    private static final int MAX_NOTEBOOK_NOTE_CHARS = 1_500;

    private static final DateTimeFormatter TIME_FORMATTER =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm XXX");

    private final NoteMapper noteMapper;
    private final NoteNotebookMapper notebookMapper;

    public ChatContext build(Long userId, Long noteId, Long notebookId, String selection) {
        StringBuilder prompt = new StringBuilder(BASE_PROMPT);
        // 模型自己没有时钟，不注入的话连"现在几点"都答不了
        prompt.append("\n当前时间：")
                .append(OffsetDateTime.now().format(TIME_FORMATTER))
                .append('\n');

        Long usedNoteId = null;
        int selectionLength = 0;

        if (StringUtils.hasText(selection)) {
            selectionLength = selection.length();
            prompt.append("\n===== 用户选中的内容 =====\n")
                    .append(truncate(selection, MAX_PRIMARY_CHARS));
        } else if (noteId != null) {
            Note note = requireNote(userId, noteId);
            usedNoteId = note.getId();
            prompt.append("\n===== 当前笔记《").append(note.getTitle()).append("》 =====\n")
                    .append(truncate(note.getContentMd(), MAX_PRIMARY_CHARS));
        }

        Long usedNotebookId = appendNotebook(prompt, userId, notebookId, usedNoteId);
        if (usedNotebookId == null && usedNoteId == null && selectionLength == 0) {
            prompt.append('\n').append(NO_CONTEXT_HINT);
        }

        return new ChatContext(usedNotebookId, usedNoteId, selectionLength, prompt.toString());
    }

    /** @return 实际注入的笔记本 id；没有注入返回 null */
    private Long appendNotebook(StringBuilder prompt, Long userId, Long notebookId, Long excludeNoteId) {
        if (notebookId == null) {
            return null;
        }
        requireNotebook(userId, notebookId);

        List<Note> notes = noteMapper.selectList(new LambdaQueryWrapper<Note>()
                .eq(Note::getUserId, userId)
                .eq(Note::getNotebookId, notebookId)
                .orderByDesc(Note::getUpdatedAt)
                .last("LIMIT " + MAX_NOTEBOOK_NOTES));

        StringBuilder block = new StringBuilder();
        int budget = MAX_NOTEBOOK_CHARS;
        for (Note note : notes) {
            if (budget <= 0) {
                break;
            }
            if (excludeNoteId != null && excludeNoteId.equals(note.getId())) {
                continue;
            }
            String body = truncate(note.getContentMd(), Math.min(MAX_NOTEBOOK_NOTE_CHARS, budget));
            block.append("### ").append(note.getTitle()).append('\n').append(body).append("\n\n");
            budget -= body.length();
        }

        if (block.isEmpty()) {
            return null;
        }
        prompt.append("\n===== 笔记本中的其他笔记 =====\n").append(block);
        return notebookId;
    }

    private Note requireNote(Long userId, Long noteId) {
        Note note = noteMapper.selectOne(new LambdaQueryWrapper<Note>()
                .eq(Note::getId, noteId)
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
        if (count == null || count == 0) {
            throw new BusinessException(ErrorCode.NOTEBOOK_NOT_FOUND);
        }
    }

    private String truncate(String text, int limit) {
        if (!StringUtils.hasText(text)) {
            return "（空）";
        }
        if (text.length() <= limit) {
            return text;
        }
        return text.substring(0, limit) + "\n……（内容过长已截断）";
    }
}
