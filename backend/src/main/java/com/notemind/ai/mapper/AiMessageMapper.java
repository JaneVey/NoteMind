package com.notemind.ai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import com.notemind.ai.entity.AiMessage;
import com.notemind.ai.model.MessageSearchRow;

import java.util.List;

@Mapper
public interface AiMessageMapper extends BaseMapper<AiMessage> {

    /**
     * 按关键词检索消息正文。
     *
     * <p>pattern 由调用方拼成 `%关键词%` 并转义过 LIKE 通配符。不要写成
     * `CONCAT('%', #{keyword}, '%')` —— concat 是变参 "any"，PostgreSQL 推断不出参数类型，
     * 会报 `could not determine data type of parameter`。
     */
    @Select("""
            SELECT m.id              AS id,
                   m.conversation_id AS conversation_id,
                   c.title           AS title,
                   c.updated_at      AS updated_at,
                   m.role            AS role,
                   m.content         AS content,
                   m.created_at      AS created_at
            FROM ai_message m
            JOIN ai_conversation c ON c.id = m.conversation_id
            WHERE m.user_id = #{userId}
              AND c.user_id = #{userId}
              AND c.origin = #{origin}
              AND m.content ILIKE #{pattern} ESCAPE '\\'
            ORDER BY c.updated_at DESC, m.id ASC
            LIMIT #{limit}
            """)
    List<MessageSearchRow> search(@Param("userId") Long userId,
                                  @Param("origin") String origin,
                                  @Param("pattern") String pattern,
                                  @Param("limit") int limit);
}
