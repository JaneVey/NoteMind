package com.notemind.knowledge.vo;

import lombok.Data;

import java.time.OffsetDateTime;

/** 列表项：不返回 rawContent，一本 PDF 几十万字没必要列表里传 */
@Data
public class KnowledgeDocumentVO {

    private Long id;

    private Long knowledgeBaseId;

    private Long userId;

    private String fileName;

    private String fileType;

    private Long fileSize;

    /** pending / processing / done / failed */
    private String chunkStatus;

    private Integer chunkCount;

    /** 逗号分隔的标签 */
    private String tags;

    /** 正文前若干字符，列表里的文字缩略图用；不含完整正文 */
    private String excerpt;

    private String errorMessage;

    private OffsetDateTime importedAt;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;
}
