package com.notemind.ai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * 对话请求。
 *
 * <p>上下文不绑定在会话上：笔记、笔记本、选中块都由每次请求携带，
 * 后端用完把实际用了什么写进 {@code ai_message.metadata}。
 *
 * <p>{@code conversationId} 为空时自动创建一个 {@code origin=ASSISTANT} 的会话。
 */
public record ChatRequest(

        @NotBlank(message = "消息内容不能为空")
        @Size(max = 8000, message = "单条消息不能超过 8000 字")
        String content,

        Long conversationId,

        /** 本次参考的笔记 */
        Long noteId,

        /** 本次的默认思路范围；为空时用会话的 notebookId 兜底 */
        Long notebookId,

        /** 选中块内容，有值时优先于整篇笔记 */
        @Size(max = 20000, message = "选中内容不能超过 20000 字")
        String selection,

        /** 编辑提问时传入被编辑的用户消息 id；新提问作为它的下一个版本保存 */
        Long editMessageId
) {
}
