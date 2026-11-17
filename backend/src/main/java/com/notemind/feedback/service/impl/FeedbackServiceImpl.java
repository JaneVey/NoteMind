package com.notemind.feedback.service.impl;

import com.notemind.feedback.dto.CreateFeedbackRequest;
import com.notemind.feedback.entity.SysFeedback;
import com.notemind.feedback.mapper.SysFeedbackMapper;
import com.notemind.feedback.model.FeedbackCategory;
import com.notemind.feedback.service.FeedbackService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
@RequiredArgsConstructor
public class FeedbackServiceImpl implements FeedbackService {

    private final SysFeedbackMapper feedbackMapper;

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void create(Long userId, CreateFeedbackRequest request) {
        SysFeedback feedback = new SysFeedback();
        feedback.setUserId(userId);
        feedback.setTargetType(request.getTargetType().trim());
        feedback.setTargetId(request.getTargetId());
        feedback.setCategory(FeedbackCategory.parse(request.getCategory()).name());
        feedback.setContent(StringUtils.hasText(request.getContent()) ? request.getContent().trim() : null);
        feedbackMapper.insert(feedback);
    }
}
