package com.notemind.ai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("ai_message")
public class AiMessage {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    private Long conversationId;

    private String role;

    private String content;

    /** 思考链单独成列，不放 metadata —— 它可能与正文一样长 */
    private String reasoningContent;

    /** 本轮上下文快照与引用，结构见《04-数据库设计规范》5.2 */
    private String metadata;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;
}
