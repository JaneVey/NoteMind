package com.notemind.ai.vo;

import lombok.Data;

import java.time.OffsetDateTime;

/** 搜索命中的一条消息，关键词拆成三段返回，前端无需解析 HTML */
@Data
public class SearchMatchVO {

    private Long messageId;

    private String role;

    private String before;

    private String keyword;

    private String after;

    private OffsetDateTime createdAt;
}
