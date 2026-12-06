package com.notemind.ai.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.notemind.ai.dto.ChatRequest;
import com.notemind.ai.dto.ChatStreamChunk;
import com.notemind.ai.dto.RetryRequest;
import com.notemind.ai.entity.AiConversation;
import com.notemind.ai.entity.AiMessage;
import com.notemind.ai.mapper.AiConversationMapper;
import com.notemind.ai.mapper.AiMessageMapper;
import com.notemind.ai.model.ChatContext;
import com.notemind.ai.model.ConversationOrigin;
import com.notemind.ai.model.MessageMetadata;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.Message;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 对话服务（流式）。
 *
 * <p>思考内容在 Spring AI 里挂在消息元数据的 {@code reasoningContent} 键上
 * （{@code OpenAiChatModel} 内部常量），该键为 null 只说明当前模型没输出思考，不是错误。
 *
 * <p>注意 reasoning 分片可能是累积值而非增量，见 {@link ReasoningDelta}。
 *
 * <p>落库时机：用户消息在流开始前写入，助手消息在流正常结束后写入。
 * 流中途出错时助手消息不落库，前端会收到一个 {@code error} 事件。
 */
@Slf4j
@Service
public class ChatService {

    /** 与 Spring AI OpenAiChatModel 内部常量保持一致 */
    private static final String REASONING_KEY = "reasoningContent";

    /** 带给模型的历史消息条数上限 */
    private static final int MAX_HISTORY_MESSAGES = 20;

    /** 会话标题取用户第一句话的前若干字 */
    private static final int TITLE_MAX_LENGTH = 20;

    private final ChatClient chatClient;
    private final String reasoningEffort;
    private final String thinkingParam;
    private final String defaultModel;
    private final String provider;
    private final int contextWindow;
    private final ChatContextBuilder contextBuilder;
    private final AiConversationMapper conversationMapper;
    private final AiMessageMapper messageMapper;
    private final ObjectMapper objectMapper;

    public ChatService(ChatClient.Builder chatClientBuilder,
                       @Value("${app.ai.reasoning-effort:}") String reasoningEffort,
                       @Value("${app.ai.thinking-param:none}") String thinkingParam,
                       @Value("${spring.ai.openai.chat.options.model:}") String defaultModel,
                       @Value("${spring.ai.model.chat:openai}") String provider,
                       @Value("${app.ai.context-window:32768}") int contextWindow,
                       ChatContextBuilder contextBuilder,
                       AiConversationMapper conversationMapper,
                       AiMessageMapper messageMapper,
                       ObjectMapper objectMapper) {
        this.chatClient = chatClientBuilder.build();
        this.reasoningEffort = reasoningEffort;
        this.thinkingParam = thinkingParam;
        this.defaultModel = defaultModel;
        this.provider = provider;
        this.contextWindow = contextWindow;
        this.contextBuilder = contextBuilder;
        this.conversationMapper = conversationMapper;
        this.messageMapper = messageMapper;
        this.objectMapper = objectMapper;
        log.info("ChatService 初始化：thinking-param={} reasoning-effort={}",
                thinkingParam,
                StringUtils.hasText(reasoningEffort) ? reasoningEffort : "(未设置)");
    }

    /**
     * 构造请求参数。
     *
     * <p>流式请求默认不返回思考内容，必须显式传思考开关；实测
     * {@code thinking:{type:enabled}} 与 {@code enable_thinking:true} 有效，{@code include_reasoning} 无效。
     * 另外 {@code reasoning_effort:"high"} 在非流式下反而会让模型不输出思考，所以默认不设 reasoning-effort。
     */
    private OpenAiChatOptions.Builder buildOptions() {
        OpenAiChatOptions.Builder builder = OpenAiChatOptions.builder();

        Map<String, Object> extra = switch (thinkingParam == null ? "none" : thinkingParam.toLowerCase()) {
            // DeepSeek 官方文档写法
            case "thinking" -> Map.of("thinking", Map.of("type", "enabled"));
            // 部分 OpenAI 兼容平台（含 Qwen 系列）的写法
            case "enable_thinking" -> Map.of("enable_thinking", true);
            default -> Map.of();
        };
        if (!extra.isEmpty()) {
            builder.extraBody(extra);
        }

        if (StringUtils.hasText(reasoningEffort)) {
            builder.reasoningEffort(reasoningEffort);
        }
        return builder;
    }

    /**
     * 流式对话。
     *
     * @return 事件流，以 {@link ChatStreamChunk#DONE} 正常结束；
     * 出错时不抛异常，而是发出一个 {@code ERROR} 事件后结束，
     * 避免前端只看到连接被切断而拿不到原因。
     */
    public Flux<ChatStreamChunk> stream(Long userId, ChatRequest request) {
        // 先校验上下文再创建会话：上下文非法时不应留下一条空会话
        AiConversation existing = request.conversationId() == null
                ? null
                : requireConversation(userId, request.conversationId());
        Long notebookId = request.notebookId() != null
                ? request.notebookId()
                : (existing == null ? null : existing.getNotebookId());
        ChatContext context = contextBuilder.build(userId, request.noteId(), notebookId, request.selection());

        // 编辑提问时，新问题要回到原提问所在的位置：该位置之后的历史属于旧版本，不能再喂给模型
        Long questionGroupId = null;
        Long historyBeforeId = null;
        if (request.editMessageId() != null) {
            if (existing == null) {
                throw new BusinessException(ErrorCode.AI_CONVERSATION_NOT_FOUND);
            }
            AiMessage original = requireUserMessage(userId, existing.getId(), request.editMessageId());
            questionGroupId = original.getQuestionGroupId() != null
                    ? original.getQuestionGroupId()
                    : original.getId();
            historyBeforeId = questionGroupId;
        }

        // 历史必须在写入本条用户消息之前读取，否则模型会把同一句话看两遍
        List<Message> history = existing == null
                ? List.of()
                : loadHistoryBefore(userId, existing.getId(), historyBeforeId);
        AiConversation conversation = existing == null ? createConversation(userId) : existing;
        Long userMessageId = saveUserMessage(userId, conversation, request, context, questionGroupId);

        return runStream(userId, conversation, context, history, request.content(), userMessageId, true);
    }

    /**
     * 重新生成：用同一条提问再调一次模型，结果作为该提问的新版本保存。
     *
     * <p>旧版本不删除 —— 前端靠 {@code reply_to_message_id} 把同一提问的多次回答归到一组翻页。
     */
    public Flux<ChatStreamChunk> retry(Long userId, RetryRequest request) {
        AiMessage target = messageMapper.selectOne(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getId, request.messageId())
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, request.conversationId()));
        if (target == null || !"assistant".equals(target.getRole())) {
            throw new BusinessException(ErrorCode.AI_MESSAGE_NOT_FOUND);
        }
        // 版本分组是后加的字段：早于该字段的回答没有 reply_to_message_id，
        // 按 id 往前找最近的那条用户消息作为它的提问
        Long userMessageId = target.getReplyToMessageId();
        if (userMessageId == null) {
            AiMessage previousUser = messageMapper.selectOne(new LambdaQueryWrapper<AiMessage>()
                    .eq(AiMessage::getUserId, userId)
                    .eq(AiMessage::getConversationId, target.getConversationId())
                    .eq(AiMessage::getRole, "user")
                    .lt(AiMessage::getId, target.getId())
                    .orderByDesc(AiMessage::getId)
                    .last("LIMIT 1"));
            if (previousUser == null) {
                throw new BusinessException(ErrorCode.AI_MESSAGE_NOT_FOUND);
            }
            userMessageId = previousUser.getId();
        }
        AiMessage userMessage = messageMapper.selectOne(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getId, userMessageId)
                .eq(AiMessage::getUserId, userId));
        if (userMessage == null) {
            throw new BusinessException(ErrorCode.AI_MESSAGE_NOT_FOUND);
        }

        AiConversation conversation = requireConversation(userId, target.getConversationId());
        MessageMetadata metadata = parseMetadata(userMessage.getMetadata());
        Long noteId = metadata == null ? null : metadata.noteId();
        Long notebookId = metadata != null && metadata.notebookId() != null
                ? metadata.notebookId()
                : conversation.getNotebookId();

        // 选中块原文没有落库，重试只能复用笔记与笔记本
        ChatContext context = contextBuilder.build(userId, noteId, notebookId, null);
        List<Message> history = loadHistoryBefore(userId, conversation.getId(), userMessageId);

        return runStream(userId, conversation, context, history, userMessage.getContent(), userMessageId, false);
    }

    private Flux<ChatStreamChunk> runStream(Long userId, AiConversation conversation, ChatContext context,
                                            List<Message> history, String userContent,
                                            Long replyToMessageId, boolean countAsNewMessage) {
        // 状态必须随每次调用创建（不能是字段），否则并发请求会互相污染
        StreamState state = new StreamState();
        long startedAt = System.currentTimeMillis();

        ChatClient.ChatClientRequestSpec spec = chatClient.prompt()
                .system(context.systemPrompt())
                .messages(history)
                .user(userContent)
                .options(buildOptions());

        return spec.stream()
                .chatResponse()
                // 用 concatMap 而非 flatMap：flatMap 不保证顺序，会导致文字乱序
                .concatMap(response -> Flux.fromIterable(toChunks(response, state)))
                // 先落库再发 done：前端收到 done 会立刻重新拉消息列表，晚一步就拉到旧数据
                .doOnComplete(() -> saveAssistantMessage(userId, conversation, context, state, startedAt,
                        replyToMessageId, countAsNewMessage))
                .concatWith(Flux.just(ChatStreamChunk.done()))
                .onErrorResume(e -> {
                    log.error("流式对话失败", e);
                    return Flux.just(ChatStreamChunk.error(
                            e.getMessage() != null ? e.getMessage() : "模型调用失败"));
                });
    }

    private AiConversation requireConversation(Long userId, Long conversationId) {
        AiConversation conversation = conversationMapper.selectOne(
                new LambdaQueryWrapper<AiConversation>()
                        .eq(AiConversation::getId, conversationId)
                        .eq(AiConversation::getUserId, userId));
        if (conversation == null) {
            throw new BusinessException(ErrorCode.AI_CONVERSATION_NOT_FOUND);
        }
        return conversation;
    }

    /** 被编辑的必须是当前会话里的一条提问，不能借 id 改到别人的消息 */
    private AiMessage requireUserMessage(Long userId, Long conversationId, Long messageId) {
        AiMessage message = messageMapper.selectOne(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getId, messageId)
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, conversationId));
        if (message == null || !"user".equals(message.getRole())) {
            throw new BusinessException(ErrorCode.AI_MESSAGE_NOT_FOUND);
        }
        return message;
    }

    private AiConversation createConversation(Long userId) {
        AiConversation conversation = new AiConversation();
        conversation.setUserId(userId);
        conversation.setTitle("新对话");
        conversation.setOrigin(ConversationOrigin.ASSISTANT.name());
        conversation.setFavorite(false);
        conversation.setMessageCount(0);
        conversation.setTokenUsage(0);
        conversationMapper.insert(conversation);
        return conversation;
    }

    /** @param beforeId 只取该消息之前的记录；为 null 表示不限制 */
    private List<Message> loadHistoryBefore(Long userId, Long conversationId, Long beforeId) {
        LambdaQueryWrapper<AiMessage> query = new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getUserId, userId)
                .eq(AiMessage::getConversationId, conversationId)
                .orderByDesc(AiMessage::getId)
                .last("LIMIT " + MAX_HISTORY_MESSAGES);
        if (beforeId != null) {
            query.lt(AiMessage::getId, beforeId);
        }
        List<AiMessage> recent = messageMapper.selectList(query);
        Collections.reverse(recent);
        recent = keepLatestQuestionVersions(recent);

        List<Message> history = new ArrayList<>(recent.size());
        for (AiMessage message : recent) {
            if ("user".equals(message.getRole())) {
                history.add(new UserMessage(message.getContent()));
            } else if ("assistant".equals(message.getRole()) && StringUtils.hasText(message.getContent())) {
                // 思考链不回传给模型：只有工具调用模式才要求回传
                history.add(new AssistantMessage(message.getContent()));
            }
        }
        return history;
    }

    /**
     * 同一道提问的多个版本只保留最新一种问法。
     *
     * <p>编辑提问不会删掉旧版本，但模型不该同时看到同一问题的两种问法；
     * 旧版本对应的回答也一并剔除，否则一条提问会以两个不同答案的形式进入上下文。
     */
    private List<AiMessage> keepLatestQuestionVersions(List<AiMessage> messages) {
        Map<Long, Long> latestByGroup = new HashMap<>();
        for (AiMessage message : messages) {
            if ("user".equals(message.getRole())) {
                latestByGroup.put(questionGroupKey(message), message.getId());
            }
        }

        Set<Long> dropped = new HashSet<>();
        for (AiMessage message : messages) {
            if ("user".equals(message.getRole())
                    && !message.getId().equals(latestByGroup.get(questionGroupKey(message)))) {
                dropped.add(message.getId());
            }
        }
        if (dropped.isEmpty()) {
            return messages;
        }

        List<AiMessage> kept = new ArrayList<>(messages.size());
        for (AiMessage message : messages) {
            if ("user".equals(message.getRole()) && dropped.contains(message.getId())) {
                continue;
            }
            if ("assistant".equals(message.getRole())
                    && message.getReplyToMessageId() != null
                    && dropped.contains(message.getReplyToMessageId())) {
                continue;
            }
            kept.add(message);
        }
        return kept;
    }

    private Long questionGroupKey(AiMessage message) {
        return message.getQuestionGroupId() != null ? message.getQuestionGroupId() : message.getId();
    }

    /** @return 新写入的用户消息 id，后续回答用它作为版本分组键 */
    private Long saveUserMessage(Long userId, AiConversation conversation, ChatRequest request,
                                 ChatContext context, Long questionGroupId) {
        AiMessage message = new AiMessage();
        message.setUserId(userId);
        message.setConversationId(conversation.getId());
        message.setRole("user");
        message.setContent(request.content());
        message.setQuestionGroupId(questionGroupId);
        message.setMetadata(toJson(new MessageMetadata(
                context.notebookId(), context.noteId(), context.selectionLength(),
                null, null, null, null, null, null)));
        messageMapper.insert(message);

        LambdaUpdateWrapper<AiConversation> wrapper = new LambdaUpdateWrapper<AiConversation>()
                .eq(AiConversation::getId, conversation.getId())
                .eq(AiConversation::getUserId, userId)
                .setSql("message_count = message_count + 1")
                .set(AiConversation::getUpdatedAt, OffsetDateTime.now());
        if (conversation.getMessageCount() == null || conversation.getMessageCount() == 0) {
            wrapper.set(AiConversation::getTitle, buildTitle(request.content()));
        }
        conversationMapper.update(null, wrapper);
        return message.getId();
    }

    private void saveAssistantMessage(Long userId, AiConversation conversation, ChatContext context,
                                      StreamState state, long startedAt, Long replyToMessageId,
                                      boolean countAsNewMessage) {
        if (!StringUtils.hasText(state.content)) {
            log.warn("模型没有返回正文，跳过落库：conversationId={}", conversation.getId());
            return;
        }
        try {
            MessageMetadata metadata = new MessageMetadata(
                    context.notebookId(),
                    context.noteId(),
                    context.selectionLength(),
                    null,
                    state.hasUsage()
                            ? new MessageMetadata.UsageTokens(state.promptTokens, state.completionTokens)
                            : null,
                    contextWindow,
                    state.model != null ? state.model : defaultModel,
                    provider,
                    System.currentTimeMillis() - startedAt);

            AiMessage message = new AiMessage();
            message.setUserId(userId);
            message.setConversationId(conversation.getId());
            message.setRole("assistant");
            message.setContent(state.content.toString());
            message.setReasoningContent(StringUtils.hasText(state.reasoning) ? state.reasoning.toString() : null);
            message.setMetadata(toJson(metadata));
            message.setReplyToMessageId(replyToMessageId);
            messageMapper.insert(message);

            LambdaUpdateWrapper<AiConversation> wrapper = new LambdaUpdateWrapper<AiConversation>()
                    .eq(AiConversation::getId, conversation.getId())
                    .eq(AiConversation::getUserId, userId)
                    .set(AiConversation::getUpdatedAt, OffsetDateTime.now());
            if (countAsNewMessage) {
                wrapper.setSql("message_count = message_count + 1");
            }
            int tokens = state.totalTokens();
            if (tokens > 0) {
                wrapper.setSql("token_usage = token_usage + {0}", tokens);
            }
            // 真实上下文用量：前端据此判断还能撑几轮，删除消息时会被置空
            if (state.promptTokens != null) {
                wrapper.set(AiConversation::getContextTokens, state.promptTokens);
            }
            if (StringUtils.hasText(metadata.model())) {
                wrapper.set(AiConversation::getModel, metadata.model());
            }
            wrapper.set(AiConversation::getProviderName, provider);
            conversationMapper.update(null, wrapper);
        } catch (Exception e) {
            // 落库失败不能让已经发完的流再吐一个 error，用户会以为回答出错了
            log.error("保存 AI 回复失败：conversationId={}", conversation.getId(), e);
        }
    }

    private List<ChatStreamChunk> toChunks(ChatResponse response, StreamState state) {
        captureMetadata(response, state);

        List<ChatStreamChunk> chunks = new ArrayList<>(2);

        Generation generation = response.getResult();
        if (generation == null) {
            // 流末尾可能有一个只带 usage 的分片，没有 Generation
            return chunks;
        }

        AssistantMessage message = generation.getOutput();

        String rawReasoning = readReasoning(message, generation);
        if (StringUtils.hasText(rawReasoning)) {
            String delta = state.reasoningDelta.next(rawReasoning);
            if (StringUtils.hasText(delta)) {
                state.reasoning.append(delta);
                chunks.add(ChatStreamChunk.reasoning(delta));
            }
        }

        String text = message.getText();
        if (StringUtils.hasText(text)) {
            state.content.append(text);
            chunks.add(ChatStreamChunk.content(text));
        }

        return chunks;
    }

    private void captureMetadata(ChatResponse response, StreamState state) {
        ChatResponseMetadata metadata = response.getMetadata();
        if (metadata == null) {
            return;
        }
        if (metadata.getUsage() != null) {
            state.promptTokens = metadata.getUsage().getPromptTokens();
            state.completionTokens = metadata.getUsage().getCompletionTokens();
        }
        if (StringUtils.hasText(metadata.getModel())) {
            state.model = metadata.getModel();
        }
    }

    /** 读取思考内容。优先取消息元数据，其次取 Generation 元数据 */
    private String readReasoning(AssistantMessage message, Generation generation) {
        Map<String, Object> messageMetadata = message.getMetadata();
        if (messageMetadata != null) {
            Object value = messageMetadata.get(REASONING_KEY);
            if (value != null) {
                return value.toString();
            }
        }
        // ChatGenerationMetadata 不是 Map，但提供了泛型 get(String)；
        // 无元数据时返回 ChatGenerationMetadata.NULL，其 get() 同样返回 null
        Object value = generation.getMetadata().get(REASONING_KEY);
        if (value != null) {
            return value.toString();
        }
        return null;
    }

    private String buildTitle(String content) {
        String normalized = content.strip().replaceAll("\\s+", " ");
        return normalized.length() <= TITLE_MAX_LENGTH
                ? normalized
                : normalized.substring(0, TITLE_MAX_LENGTH) + "…";
    }

    private String toJson(MessageMetadata metadata) {
        try {
            return objectMapper.writeValueAsString(metadata);
        } catch (JacksonException e) {
            // metadata 只是附注，序列化失败不应影响对话本身
            log.warn("消息 metadata 序列化失败", e);
            return null;
        }
    }

    /** 重试时从原提问的 metadata 里恢复当时的上下文范围 */
    private MessageMetadata parseMetadata(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        try {
            return objectMapper.readValue(raw, MessageMetadata.class);
        } catch (JacksonException e) {
            log.warn("消息 metadata 解析失败，重试将只用会话的默认范围：{}", raw);
            return null;
        }
    }

    /** 一次流式调用的累积状态 */
    private static final class StreamState {

        private final StringBuilder content = new StringBuilder();
        private final StringBuilder reasoning = new StringBuilder();
        private final ReasoningDelta reasoningDelta = new ReasoningDelta();
        private Integer promptTokens;
        private Integer completionTokens;
        private String model;

        private boolean hasUsage() {
            return promptTokens != null || completionTokens != null;
        }

        private int totalTokens() {
            return (promptTokens == null ? 0 : promptTokens)
                    + (completionTokens == null ? 0 : completionTokens);
        }
    }

    /**
     * 思考内容增量计算器。
     *
     * <p>上游行为不确定，两种都要兼容：新值以已发出内容为前缀时视为累积式，只取后缀；
     * 否则视为独立增量，原样发出。都把每片直接推送会导致界面疯狂重复。
     */
    static final class ReasoningDelta {

        private final StringBuilder emitted = new StringBuilder();

        String next(String raw) {
            String previous = emitted.toString();

            String delta;
            if (!previous.isEmpty() && raw.startsWith(previous)) {
                // 累积式：raw 是"已有内容 + 新增"
                delta = raw.substring(previous.length());
            } else if (raw.equals(previous)) {
                // 完全没有变化（例如模型在思考但该片无新增）
                delta = "";
            } else {
                // 增量式，或上游重置了内容
                delta = raw;
            }

            emitted.append(delta);

            if (log.isDebugEnabled()) {
                log.debug("reasoning 分片: raw长度={} 已发出={} 本次增量={}",
                        raw.length(), previous.length(), delta.length());
            }
            return delta;
        }
    }
}
