package com.notemind.note.vo;

import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 笔记列表项：不含正文，{@code excerpt} 是正文前 200 个字符；
 * 带关键词查询时换成命中位置附近的一段，{@code matchCount} 是标题与正文的命中总数。
 */
@Data
public class NoteListItemVO {

    private Long id;

    private Long userId;

    private Long notebookId;

    private Long folderId;

    private String title;

    private String excerpt;

    private Integer wordCount;

    private Boolean pinned;

    /** 关键词命中次数；列表查询（无关键词）为 0 */
    private Integer matchCount;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;
}
