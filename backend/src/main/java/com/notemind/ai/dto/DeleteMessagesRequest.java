package com.notemind.ai.dto;

import jakarta.validation.constraints.NotEmpty;

import java.util.List;

/** 批量删除消息（提问与对应回答作为一组一起删） */
public record DeleteMessagesRequest(

        @NotEmpty(message = "请选择要删除的消息")
        List<Long> messageIds
) {
}
