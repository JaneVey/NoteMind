package com.notemind.feedback.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/** 通用反馈请求：任何模块都能用，只要给出对象类型与 id */
@Data
public class CreateFeedbackRequest {

    @NotBlank(message = "反馈对象类型不能为空")
    @Size(max = 30, message = "反馈对象类型过长")
    private String targetType;

    private Long targetId;

    @NotBlank(message = "请选择反馈分类")
    @Size(max = 50, message = "反馈分类过长")
    private String category;

    @Size(max = 2000, message = "补充说明不能超过 2000 字")
    private String content;
}
