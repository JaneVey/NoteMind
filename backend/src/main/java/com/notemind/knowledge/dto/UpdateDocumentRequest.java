package com.notemind.knowledge.dto;

import jakarta.validation.constraints.Size;
import lombok.Data;

/** 局部更新：字段为 null 表示不修改；tags 传空串表示清空 */
@Data
public class UpdateDocumentRequest {

    @Size(max = 500, message = "文件名不能超过 500 个字符")
    private String fileName;

    @Size(max = 500, message = "标签不能超过 500 个字符")
    private String tags;

    /** 移动目标知识库；不传表示不移动 */
    private Long knowledgeBaseId;
}
