package com.notemind.knowledge.controller;

import com.notemind.common.result.Result;
import com.notemind.framework.security.SecurityUtils;
import com.notemind.knowledge.dto.ReorderKnowledgeBaseRequest;
import com.notemind.knowledge.dto.SaveKnowledgeBaseRequest;
import com.notemind.knowledge.dto.UpdateKnowledgeBaseRequest;
import com.notemind.knowledge.service.KnowledgeBaseService;
import com.notemind.knowledge.vo.KnowledgeBaseVO;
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
@RequestMapping("/api/knowledge-bases")
@RequiredArgsConstructor
public class KnowledgeBaseController {

    private final KnowledgeBaseService knowledgeBaseService;

    @GetMapping
    public Result<List<KnowledgeBaseVO>> list(@RequestParam(required = false) String keyword) {
        return Result.success(knowledgeBaseService.list(SecurityUtils.currentUserId(), keyword));
    }

    @PatchMapping("/order")
    public Result<Void> reorder(@Valid @RequestBody ReorderKnowledgeBaseRequest request) {
        knowledgeBaseService.reorder(SecurityUtils.currentUserId(), request.ids());
        return Result.success();
    }

    @PostMapping
    public Result<KnowledgeBaseVO> create(@Valid @RequestBody SaveKnowledgeBaseRequest request) {
        return Result.success(knowledgeBaseService.create(SecurityUtils.currentUserId(), request));
    }

    @PatchMapping("/{id}")
    public Result<KnowledgeBaseVO> update(@PathVariable Long id,
                                          @Valid @RequestBody UpdateKnowledgeBaseRequest request) {
        return Result.success(knowledgeBaseService.update(SecurityUtils.currentUserId(), id, request));
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id,
                               @RequestParam(defaultValue = "false") boolean force) {
        knowledgeBaseService.delete(SecurityUtils.currentUserId(), id, force);
        return Result.success();
    }
}
