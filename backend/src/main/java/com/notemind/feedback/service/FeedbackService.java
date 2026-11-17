package com.notemind.feedback.service;

import com.notemind.feedback.dto.CreateFeedbackRequest;

public interface FeedbackService {

    void create(Long userId, CreateFeedbackRequest request);
}
