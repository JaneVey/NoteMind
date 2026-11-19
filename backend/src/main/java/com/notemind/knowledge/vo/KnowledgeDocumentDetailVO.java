package com.notemind.knowledge.vo;

import lombok.Data;
import lombok.EqualsAndHashCode;

/** 详情：额外返回解析出的纯文本 */
@Data
@EqualsAndHashCode(callSuper = true)
public class KnowledgeDocumentDetailVO extends KnowledgeDocumentVO {

    private String rawContent;
}
