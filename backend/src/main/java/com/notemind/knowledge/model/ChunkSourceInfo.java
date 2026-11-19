package com.notemind.knowledge.model;

import java.util.List;

/**
 * 写入 {@code knowledge_chunk.source_info} 的结构，对应《04-数据库设计规范》5.2。
 *
 * <p>引用溯源只读这里，不再另外定义一套字段名。
 */
public record ChunkSourceInfo(

        /** document / note */
        String sourceType,

        Long documentId,

        Long noteId,

        String fileName,

        /** 文档类才有页码；Tika 按整篇解析时为空 */
        Integer pageStart,

        Integer pageEnd,

        /** 标题层级路径，如 ["第3章", "事务管理"] */
        List<String> headingPath,

        Integer chunkIndex,

        /** 检索时的相似度，写入时为空 */
        Double score
) {
}
