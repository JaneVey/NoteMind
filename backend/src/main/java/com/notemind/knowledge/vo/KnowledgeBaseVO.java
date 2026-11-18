package com.notemind.knowledge.vo;

import lombok.Data;

import java.time.OffsetDateTime;

@Data
public class KnowledgeBaseVO {

    private Long id;

    private Long userId;

    private String name;

    private String description;

    private String icon;

    private Integer sortOrder;

    /** 未删除的文档数，由查询聚合得到，不是表字段 */
    private Integer documentCount;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;
}
