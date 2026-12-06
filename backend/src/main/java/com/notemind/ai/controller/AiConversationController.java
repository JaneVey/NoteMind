package com.notemind.ai.controller;

import com.notemind.ai.dto.CreateConversationRequest;
import com.notemind.ai.dto.DeleteMessagesRequest;
import com.notemind.ai.dto.UpdateConversationRequest;
import com.notemind.ai.dto.UpdateFavoriteRequest;
import com.notemind.ai.service.ConversationService;
import com.notemind.ai.vo.ConversationMessagesVO;
import com.notemind.ai.vo.ConversationVO;
import com.notemind.ai.vo.SearchGroupVO;
import com.notemind.common.result.Result;
import com.notemind.framework.security.SecurityUtils;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/ai/conversations")
@RequiredArgsConstructor
public class AiConversationController {

    private final ConversationService conversationService;

    @GetMapping
    public Result<List<ConversationVO>> list(@RequestParam(defaultValue = "ASSISTANT") String origin) {
        return Result.success(conversationService.list(SecurityUtils.currentUserId(), origin));
    }

    @PostMapping
    public Result<ConversationVO> create(@Valid @RequestBody CreateConversationRequest request) {
        return Result.success(conversationService.create(SecurityUtils.currentUserId(), request));
    }

    @GetMapping("/search")
    public Result<List<SearchGroupVO>> search(@RequestParam("q") String keyword,
                                              @RequestParam(defaultValue = "ASSISTANT") String origin) {
        return Result.success(conversationService.search(SecurityUtils.currentUserId(), origin, keyword));
    }

    @GetMapping("/{id}/messages")
    public Result<ConversationMessagesVO> messages(@PathVariable Long id) {
        return Result.success(conversationService.messages(SecurityUtils.currentUserId(), id));
    }

    @PostMapping("/{id}/messages/delete")
    public Result<Boolean> deleteMessages(@PathVariable Long id,
                                          @Valid @RequestBody DeleteMessagesRequest request) {
        return Result.success(conversationService.deleteMessages(
                SecurityUtils.currentUserId(), id, request.messageIds()));
    }

    @PatchMapping("/{id}")
    public Result<ConversationVO> update(@PathVariable Long id,
                                         @Valid @RequestBody UpdateConversationRequest request) {
        return Result.success(conversationService.update(SecurityUtils.currentUserId(), id, request));
    }

    @PatchMapping("/{id}/favorite")
    public Result<ConversationVO> updateFavorite(@PathVariable Long id,
                                                 @Valid @RequestBody UpdateFavoriteRequest request) {
        return Result.success(conversationService.updateFavorite(
                SecurityUtils.currentUserId(), id, request.getFavorite()));
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        conversationService.delete(SecurityUtils.currentUserId(), id);
        return Result.success();
    }
}
