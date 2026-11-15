package com.notemind.ai.dto;

import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class CreateConversationRequest {

    @Size(max = 255, message = "标题不能超过 255 个字符")
    private String title;

    /** 创建入口：ASSISTANT / NOTE / KNOWLEDGE，缺省 ASSISTANT */
    private String origin;

    /** 笔记侧边栏创建的会话记录默认思路范围 */
    private Long notebookId;
}
