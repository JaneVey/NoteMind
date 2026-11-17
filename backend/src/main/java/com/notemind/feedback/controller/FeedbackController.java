package com.notemind.feedback.controller;

import com.notemind.common.result.Result;
import com.notemind.feedback.dto.CreateFeedbackRequest;
import com.notemind.feedback.service.FeedbackService;
import com.notemind.framework.security.SecurityUtils;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/feedback")
@RequiredArgsConstructor
public class FeedbackController {

    private final FeedbackService feedbackService;

    @PostMapping
    public Result<Void> create(@Valid @RequestBody CreateFeedbackRequest request) {
        feedbackService.create(SecurityUtils.currentUserId(), request);
        return Result.success();
    }
}
