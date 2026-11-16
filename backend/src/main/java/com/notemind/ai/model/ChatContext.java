package com.notemind.ai.model;

/**
 * 本轮请求的上下文。
 *
 * @param notebookId      实际使用的笔记本；未用为 null
 * @param noteId          实际使用的笔记；未用为 null
 * @param selectionLength 选中块长度；未选中为 0
 * @param systemPrompt    组装好的系统提示
 */
public record ChatContext(
        Long notebookId,
        Long noteId,
        int selectionLength,
        String systemPrompt
) {
}
