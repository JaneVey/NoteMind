package com.notemind.knowledge.dto;

import jakarta.validation.constraints.NotEmpty;

import java.util.List;

/** 拖拽排序后的完整 id 顺序，下标即新的 sort_order */
public record ReorderKnowledgeBaseRequest(

        @NotEmpty(message = "排序列表不能为空")
        List<Long> ids
) {
}
