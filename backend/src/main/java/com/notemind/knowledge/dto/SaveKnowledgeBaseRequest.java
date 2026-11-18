package com.notemind.knowledge.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class SaveKnowledgeBaseRequest {

    @NotBlank(message = "知识库名称不能为空")
    @Size(max = 255, message = "知识库名称不能超过 255 个字符")
    private String name;

    @Size(max = 1000, message = "描述不能超过 1000 个字符")
    private String description;

    @Size(max = 500, message = "图标不能超过 500 个字符")
    private String icon;

    private Integer sortOrder;
}
