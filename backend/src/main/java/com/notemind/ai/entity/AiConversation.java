package com.notemind.ai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("ai_conversation")
public class AiConversation {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    private String title;

    /** 创建入口：ASSISTANT / NOTE / KNOWLEDGE，三个列表各自只看自己的 */
    private String origin;

    /** 默认思路范围，仅笔记侧边栏创建的会话有值 */
    private Long notebookId;

    private String providerName;

    private String model;

    @TableField("is_favorite")
    private Boolean favorite;

    private Integer messageCount;

    private Integer tokenUsage;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;
}
