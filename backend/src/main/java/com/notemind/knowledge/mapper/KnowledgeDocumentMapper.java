package com.notemind.knowledge.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import com.notemind.knowledge.entity.KnowledgeDocument;
import com.notemind.knowledge.vo.KnowledgeDocumentVO;

import java.util.List;

@Mapper
public interface KnowledgeDocumentMapper extends BaseMapper<KnowledgeDocument> {

    /**
     * 列表查询：正文只取前 140 个字符做文字缩略图，不返回完整内容。
     *
     * <p>自定义 SQL 不会自动带逻辑删除条件，is_deleted 必须手写。
     */
    @Select("""
            SELECT id, user_id, knowledge_base_id, file_name, file_type, file_size,
                   chunk_status, chunk_count, tags, error_message, imported_at,
                   created_at, updated_at,
                   LEFT(raw_content, 140) AS excerpt
            FROM knowledge_document
            WHERE user_id = #{userId}
              AND knowledge_base_id = #{knowledgeBaseId}
              AND is_deleted = FALSE
            ORDER BY created_at DESC
            """)
    List<KnowledgeDocumentVO> selectVoList(@Param("userId") Long userId,
                                           @Param("knowledgeBaseId") Long knowledgeBaseId);
}
