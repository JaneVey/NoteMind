package com.notemind.knowledge.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.notemind.knowledge.entity.KnowledgeBase;
import com.notemind.knowledge.vo.KnowledgeBaseVO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface KnowledgeBaseMapper extends BaseMapper<KnowledgeBase> {

    /**
     * 列表带上文档数。
     *
     * <p>子查询而不是 LEFT JOIN + GROUP BY：文档表有 (knowledge_base_id, is_deleted) 索引，
     * 每个知识库一次索引查找，比分组聚合更直观。
     *
     * @param pattern 已转义的 `%关键词%`；为 null 表示不按名称过滤
     */
    @Select("""
            <script>
            SELECT b.id, b.user_id, b.name, b.description, b.icon, b.sort_order,
                   b.created_at, b.updated_at,
                   (SELECT COUNT(*) FROM knowledge_document d
                     WHERE d.knowledge_base_id = b.id AND d.is_deleted = FALSE) AS document_count
            FROM knowledge_base b
            WHERE b.user_id = #{userId} AND b.is_deleted = FALSE
            <if test="pattern != null">
              AND b.name ILIKE #{pattern}
            </if>
            ORDER BY b.sort_order ASC, b.updated_at DESC
            </script>
            """)
    List<KnowledgeBaseVO> selectVoList(@Param("userId") Long userId, @Param("pattern") String pattern);
}
