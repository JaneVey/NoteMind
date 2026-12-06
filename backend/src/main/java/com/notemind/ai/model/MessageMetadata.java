package com.notemind.ai.model;

import java.util.List;

/**
 * 写入 {@code ai_message.metadata} 的结构，对应《04-数据库设计规范》5.2。
 *
 * <p>记录的是本轮实际用了什么，是快照不是指针：此后删笔记、删知识库都不影响这条记录。
 *
 * <p>用记录类而不是 {@code Map} 序列化，字段名一旦定下就不会随手改动。
 */
public record MessageMetadata(

        Long notebookId,

        Long noteId,

        /** 选中块长度；正文可能很长，只记长度 */
        Integer selectionLength,

        /** 知识库模块接入后使用 */
        List<Long> knowledgeBaseIds,

        UsageTokens usage,

        /** 本轮使用的模型上下文窗口；前端据此判断当前对话还能撑几轮 */
        Integer contextWindow,

        String model,

        String provider,

        Long elapsedMs
) {

    public record UsageTokens(Integer promptTokens, Integer completionTokens) {
    }
}
