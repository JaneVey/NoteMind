package com.notemind.knowledge.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("knowledge_document")
public class KnowledgeDocument {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long knowledgeBaseId;

    private Long noteId;

    private Long userId;

    private String fileName;

    private String fileType;

    private Long fileSize;

    private String storagePath;

    private String rawContent;

    private String chunkStatus;

    private Integer chunkCount;

    /** 逗号分隔的标签，如 "面试,Java"；只用于展示与筛选，不做关联表 */
    private String tags;

    private String errorMessage;

    private OffsetDateTime importedAt;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;

    @TableLogic
    @TableField("is_deleted")
    private Boolean deleted;
}
