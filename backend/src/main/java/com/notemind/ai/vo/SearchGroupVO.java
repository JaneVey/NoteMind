package com.notemind.ai.vo;

import lombok.Data;

import java.time.OffsetDateTime;
import java.util.List;

/** 按会话聚合的搜索结果 */
@Data
public class SearchGroupVO {

    private Long conversationId;

    private String title;

    private OffsetDateTime updatedAt;

    private List<SearchMatchVO> matches;
}
