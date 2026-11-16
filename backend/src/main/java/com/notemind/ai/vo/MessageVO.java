package com.notemind.ai.vo;

import tools.jackson.databind.JsonNode;
import lombok.Data;

import java.time.OffsetDateTime;

@Data
public class MessageVO {

    private Long id;

    private Long conversationId;

    private String role;

    private String content;

    private String reasoningContent;

    /** 本轮上下文快照与引用；结构见《04-数据库设计规范》5.2 */
    private JsonNode metadata;

    /** 回答所属的提问；同一提问的多次回答用它分组 */
    private Long replyToMessageId;

    private OffsetDateTime createdAt;
}
