package com.notemind.knowledge.service;

import com.notemind.knowledge.dto.SaveKnowledgeBaseRequest;
import com.notemind.knowledge.dto.UpdateKnowledgeBaseRequest;
import com.notemind.knowledge.vo.KnowledgeBaseVO;

import java.util.List;

public interface KnowledgeBaseService {

    List<KnowledgeBaseVO> list(Long userId, String keyword);

    /** 按 ids 顺序重排 sort_order */
    void reorder(Long userId, List<Long> ids);

    KnowledgeBaseVO create(Long userId, SaveKnowledgeBaseRequest request);

    /** 局部更新：只处理请求中出现的字段 */
    KnowledgeBaseVO update(Long userId, Long id, UpdateKnowledgeBaseRequest request);

    /**
     * @param force false 时非空知识库会被拒绝；true 时连同文档与知识块一并处理
     */
    void delete(Long userId, Long id, boolean force);
}
