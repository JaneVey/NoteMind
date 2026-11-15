package com.notemind.ai.vo;

import lombok.Data;

import java.time.OffsetDateTime;

@Data
public class ConversationVO {

    private Long id;

    private String title;

    /** ASSISTANT / NOTE / KNOWLEDGE */
    private String origin;

    private Long notebookId;

    private String providerName;

    private String model;

    private Boolean favorite;

    private Integer messageCount;

    private Integer tokenUsage;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;
}
