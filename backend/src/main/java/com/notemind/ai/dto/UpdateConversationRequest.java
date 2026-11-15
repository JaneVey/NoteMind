package com.notemind.ai.dto;

import jakarta.validation.constraints.Size;
import lombok.Data;

/** 局部更新：字段为 null 表示不修改 */
@Data
public class UpdateConversationRequest {

    @Size(max = 255, message = "标题不能超过 255 个字符")
    private String title;
}
