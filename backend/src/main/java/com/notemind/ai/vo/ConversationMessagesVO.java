package com.notemind.ai.vo;

import lombok.AllArgsConstructor;
import lombok.Data;

import java.util.List;

/**
 * 一个会话的全部消息，附带当前上下文用量。
 *
 * <p>{@code contextTokens} 是最后一次回答实际发给模型的量。删除消息后置空，
 * 说明这个值已经对不上剩余内容了，由前端按剩余消息估算。
 */
@Data
@AllArgsConstructor
public class ConversationMessagesVO {

    private List<MessageVO> messages;

    private Integer contextTokens;
}
