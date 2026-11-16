package com.notemind.ai.dto;

import jakarta.validation.constraints.NotNull;

/** 重新生成某一条回答 */
public record RetryRequest(

        @NotNull(message = "会话不能为空")
        Long conversationId,

        @NotNull(message = "消息不能为空")
        Long messageId
) {
}
