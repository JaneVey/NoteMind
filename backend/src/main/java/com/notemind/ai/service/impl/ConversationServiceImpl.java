package com.notemind.ai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.notemind.ai.dto.CreateConversationRequest;
import com.notemind.ai.dto.UpdateConversationRequest;
import com.notemind.ai.entity.AiConversation;
import com.notemind.ai.entity.AiMessage;
import com.notemind.ai.mapper.AiConversationMapper;
import com.notemind.ai.mapper.AiMessageMapper;
import com.notemind.ai.model.ConversationOrigin;
import com.notemind.ai.model.MessageSearchRow;
import com.notemind.ai.service.ConversationService;
import com.notemind.ai.vo.ConversationMessagesVO;
import com.notemind.ai.vo.ConversationVO;
import com.notemind.ai.vo.MessageVO;
import com.notemind.ai.vo.SearchGroupVO;
import com.notemind.ai.vo.SearchMatchVO;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.note.entity.NoteNotebook;
import com.notemind.note.mapper.NoteNotebookMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
@RequiredArgsConstructor
public class ConversationServiceImpl implements ConversationService {

    /** 单次检索返回的消息条数上限，避免关键词太常见时把整库拉出来 */
    private static final int SEARCH_LIMIT = 200;
    private static final int SNIPPET_BEFORE = 24;
    private static final int SNIPPET_AFTER = 56;

    private final AiConversationMapper conversationMapper;
    private final AiMessageMapper messageMapper;
    private final NoteNotebookMapper notebookMapper;
    private final ObjectMapper objectMapper;

    @Override
    public List<ConversationVO> list(Long userId, String origin) {
        ConversationOrigin parsed = ConversationOrigin.parse(origin);
        List<AiConversation> conversations = conversationMapper.selectList(
                new LambdaQueryWrapper<AiConversation>()
                        .eq(AiConversation::getUserId, userId)
                        .eq(AiConversation::getOrigin, parsed.name())
                        .orderByDesc(AiConversation::getUpdatedAt)
                        .orderByDesc(AiConversation::getId));
        return conversations.stream().map(this::toVO).toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ConversationVO create(Long userId, CreateConversationRequest request) {
        ConversationOrigin origin = ConversationOrigin.parse(request.getOrigin());
        if (request.getNotebookId() != null) {
            requireNotebook(userId, request.getNotebookId());
        }

        AiConversation conversation = new AiConversation();
        conversation.setUserId(userId);
        conversation.setTitle(StringUtils.hasText(request.getTitle())
                ? request.getTitle().trim()
                : "新对话");
        conversation.setOrigin(origin.name());
        conversation.setNotebookId(request.getNotebookId());
        conversation.setFavorite(false);
        conversation.setMessageCount(0);
        conversation.setTokenUsage(0);
        conversationMapper.insert(conversation);
        return toVO(conversation);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ConversationVO update(Long userId, Long id, UpdateConversationRequest request) {
        requireOwned(userId, id);

        if (request.getTitle() != null) {
            if (request.getTitle().isBlank()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "标题不能为空");
            }
            conversationMapper.update(null, new LambdaUpdateWrapper<AiConversation>()
                    .eq(AiConversation::getId, id)
                    .eq(AiConversation::getUserId, userId)
                    .set(AiConversation::getTitle, request.getTitle().trim())
                    .set(AiConversation::getUpdatedAt, OffsetDateTime.now()));
        }
        return toVO(requireOwned(userId, id));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ConversationVO updateFavorite(Long userId, Long id, boolean favorite) {
        requireOwned(userId, id);
        // 收藏不刷新 updated_at：列表按更新时间排序，否则点一下收藏就会把对话顶到最前
        conversationMapper.update(null, new LambdaUpdateWrapper<AiConversation>()
                .eq(AiConversation::getId, id)
                .eq(AiConversation::getUserId, userId)
                .set(AiConversation::getFavorite, favorite));
        return toVO(requireOwned(userId, id));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void delete(Long userId, Long id) {
        requireOwned(userId, id);
        messageMapper.delete(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, id));
        conversationMapper.delete(new LambdaQueryWrapper<AiConversation>()
                .eq(AiConversation::getId, id)
                .eq(AiConversation::getUserId, userId));
    }

    @Override
    public ConversationMessagesVO messages(Long userId, Long conversationId) {
        AiConversation conversation = requireOwned(userId, conversationId);
        List<AiMessage> messages = messageMapper.selectList(
                new LambdaQueryWrapper<AiMessage>()
                        .eq(AiMessage::getUserId, userId)
                        .eq(AiMessage::getConversationId, conversationId)
                        .orderByAsc(AiMessage::getId));
        return new ConversationMessagesVO(
                messages.stream().map(this::toMessageVO).toList(),
                conversation.getContextTokens());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public boolean deleteMessages(Long userId, Long conversationId, List<Long> messageIds) {
        requireOwned(userId, conversationId);
        if (messageIds == null || messageIds.isEmpty()) {
            return false;
        }
        int deleted = messageMapper.delete(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, conversationId)
                .in(AiMessage::getId, messageIds));
        if (deleted == 0) {
            return false;
        }

        // 以实际剩余条数为准：message_count 是冗余计数，不能拿它判断对话是否真的空了
        Long remaining = messageMapper.selectCount(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, conversationId));
        if (remaining != null && remaining == 0) {
            conversationMapper.delete(new LambdaQueryWrapper<AiConversation>()
                    .eq(AiConversation::getId, conversationId)
                    .eq(AiConversation::getUserId, userId));
            return true;
        }

        // 计数与用量都按剩余消息重算，不能拿删除条数去减：
        // 重新生成的回答从不计入 message_count，相减会把计数减到 0，而用户看到的那几轮其实还在
        conversationMapper.update(null, new LambdaUpdateWrapper<AiConversation>()
                .eq(AiConversation::getId, conversationId)
                .eq(AiConversation::getUserId, userId)
                .set(AiConversation::getMessageCount, remaining == null ? 0 : remaining.intValue())
                .set(AiConversation::getTokenUsage, messageMapper.sumTokenUsage(userId, conversationId))
                // 已用量是删除前那一轮的快照，删掉旧消息后不再对得上，交给前端重新估算
                .set(AiConversation::getContextTokens, null)
                .set(AiConversation::getUpdatedAt, OffsetDateTime.now()));
        return false;
    }

    @Override
    public List<SearchGroupVO> search(Long userId, String origin, String keyword) {
        String trimmed = keyword == null ? "" : keyword.trim();
        if (trimmed.isEmpty()) {
            return List.of();
        }
        ConversationOrigin parsed = ConversationOrigin.parse(origin);
        List<MessageSearchRow> rows = messageMapper.search(
                userId, parsed.name(), "%" + escapeLike(trimmed) + "%", SEARCH_LIMIT);

        Map<Long, SearchGroupVO> groups = new LinkedHashMap<>();
        for (MessageSearchRow row : rows) {
            SearchMatchVO match = toSearchMatch(row, trimmed);
            if (match == null) {
                continue;
            }
            SearchGroupVO group = groups.computeIfAbsent(row.getConversationId(), id -> {
                SearchGroupVO created = new SearchGroupVO();
                created.setConversationId(id);
                created.setTitle(row.getTitle());
                created.setUpdatedAt(row.getUpdatedAt());
                created.setMatches(new ArrayList<>());
                return created;
            });
            group.getMatches().add(match);
        }
        return new ArrayList<>(groups.values());
    }

    private SearchMatchVO toSearchMatch(MessageSearchRow row, String keyword) {
        String content = row.getContent() == null ? "" : row.getContent();
        int index = content.toLowerCase().indexOf(keyword.toLowerCase());
        if (index < 0) {
            return null;
        }
        int start = Math.max(0, index - SNIPPET_BEFORE);
        int end = Math.min(content.length(), index + keyword.length() + SNIPPET_AFTER);

        SearchMatchVO vo = new SearchMatchVO();
        vo.setMessageId(row.getId());
        vo.setRole(row.getRole());
        vo.setBefore((start > 0 ? "…" : "") + oneLine(content.substring(start, index)));
        vo.setKeyword(oneLine(content.substring(index, index + keyword.length())));
        vo.setAfter(oneLine(content.substring(index + keyword.length(), end))
                + (end < content.length() ? "…" : ""));
        vo.setCreatedAt(row.getCreatedAt());
        return vo;
    }

    private String oneLine(String value) {
        return value.replaceAll("\\s+", " ");
    }

    /** 用户输入的 % 与 _ 是普通字符，不能当成 LIKE 通配符 */
    private String escapeLike(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private AiConversation requireOwned(Long userId, Long id) {
        AiConversation conversation = conversationMapper.selectOne(
                new LambdaQueryWrapper<AiConversation>()
                        .eq(AiConversation::getId, id)
                        .eq(AiConversation::getUserId, userId));
        if (conversation == null) {
            throw new BusinessException(ErrorCode.AI_CONVERSATION_NOT_FOUND);
        }
        return conversation;
    }

    private void requireNotebook(Long userId, Long notebookId) {
        Long count = notebookMapper.selectCount(new LambdaQueryWrapper<NoteNotebook>()
                .eq(NoteNotebook::getId, notebookId)
                .eq(NoteNotebook::getUserId, userId));
        if (count == null || count == 0) {
            throw new BusinessException(ErrorCode.NOTEBOOK_NOT_FOUND);
        }
    }

    private ConversationVO toVO(AiConversation conversation) {
        ConversationVO vo = new ConversationVO();
        vo.setId(conversation.getId());
        vo.setTitle(conversation.getTitle());
        vo.setOrigin(conversation.getOrigin());
        vo.setNotebookId(conversation.getNotebookId());
        vo.setProviderName(conversation.getProviderName());
        vo.setModel(conversation.getModel());
        vo.setFavorite(conversation.getFavorite());
        vo.setMessageCount(conversation.getMessageCount());
        vo.setTokenUsage(conversation.getTokenUsage());
        vo.setCreatedAt(conversation.getCreatedAt());
        vo.setUpdatedAt(conversation.getUpdatedAt());
        return vo;
    }

    private MessageVO toMessageVO(AiMessage message) {
        MessageVO vo = new MessageVO();
        vo.setId(message.getId());
        vo.setConversationId(message.getConversationId());
        vo.setRole(message.getRole());
        vo.setContent(message.getContent());
        vo.setReasoningContent(message.getReasoningContent());
        vo.setMetadata(parseMetadata(message.getMetadata()));
        vo.setReplyToMessageId(message.getReplyToMessageId());
        vo.setQuestionGroupId(message.getQuestionGroupId());
        vo.setCreatedAt(message.getCreatedAt());
        return vo;
    }

    private JsonNode parseMetadata(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        try {
            return objectMapper.readTree(raw);
        } catch (JacksonException e) {
            // 历史数据损坏不应导致整个消息列表 500，跳过附注即可
            log.warn("消息 metadata 不是合法 JSON，已忽略：{}", raw);
            return null;
        }
    }
}
