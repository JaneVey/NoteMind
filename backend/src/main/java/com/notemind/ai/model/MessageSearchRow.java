package com.notemind.ai.model;

import lombok.Data;

import java.time.OffsetDateTime;

/** 全文检索命中的一条消息 */
@Data
public class MessageSearchRow {

    private Long id;

    private Long conversationId;

    private String title;

    private OffsetDateTime updatedAt;

    private String role;

    private String content;

    private OffsetDateTime createdAt;
}
