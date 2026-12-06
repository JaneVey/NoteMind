package com.notemind.ai.service;

import com.notemind.ai.dto.CreateConversationRequest;
import com.notemind.ai.dto.UpdateConversationRequest;
import com.notemind.ai.vo.ConversationMessagesVO;
import com.notemind.ai.vo.ConversationVO;
import com.notemind.ai.vo.SearchGroupVO;

import java.util.List;

public interface ConversationService {

    /** 按创建入口分区查询；origin 为空时按 ASSISTANT */
    List<ConversationVO> list(Long userId, String origin);

    ConversationVO create(Long userId, CreateConversationRequest request);

    ConversationVO update(Long userId, Long id, UpdateConversationRequest request);

    ConversationVO updateFavorite(Long userId, Long id, boolean favorite);

    /** 硬删会话；其消息由本方法显式删除（不使用数据库级联） */
    void delete(Long userId, Long id);

    ConversationMessagesVO messages(Long userId, Long conversationId);

    /**
     * 批量删除消息，并同步会话的消息计数。
     *
     * @return 会话是否因消息被删空而一并删除
     */
    boolean deleteMessages(Long userId, Long conversationId, List<Long> messageIds);

    /** 按关键词检索消息正文，按会话聚合返回 */
    List<SearchGroupVO> search(Long userId, String origin, String keyword);
}
