package com.notemind.knowledge.controller;

import com.notemind.common.result.Result;
import com.notemind.framework.security.SecurityUtils;
import com.notemind.knowledge.dto.UpdateDocumentRequest;
import com.notemind.knowledge.service.KnowledgeDocumentService;
import com.notemind.knowledge.vo.KnowledgeDocumentDetailVO;
import com.notemind.knowledge.vo.KnowledgeDocumentVO;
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
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class KnowledgeDocumentController {

    private final KnowledgeDocumentService documentService;

    @GetMapping("/knowledge-bases/{kbId}/documents")
    public Result<List<KnowledgeDocumentVO>> list(@PathVariable Long kbId) {
        return Result.success(documentService.list(SecurityUtils.currentUserId(), kbId));
    }

    @PostMapping("/knowledge-bases/{kbId}/documents")
    public Result<KnowledgeDocumentVO> upload(@PathVariable Long kbId,
                                              @RequestParam("file") MultipartFile file,
                                              @RequestParam(defaultValue = "reject") String onDuplicate) {
        return Result.success(documentService.upload(
                SecurityUtils.currentUserId(), kbId, file, onDuplicate));
    }

    @PatchMapping("/knowledge-documents/{id}")
    public Result<KnowledgeDocumentVO> update(@PathVariable Long id,
                                              @Valid @RequestBody UpdateDocumentRequest request) {
        return Result.success(documentService.update(SecurityUtils.currentUserId(), id, request));
    }

    @GetMapping("/knowledge-documents/{id}")
    public Result<KnowledgeDocumentDetailVO> detail(@PathVariable Long id) {
        return Result.success(documentService.detail(SecurityUtils.currentUserId(), id));
    }

    @DeleteMapping("/knowledge-documents/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        documentService.delete(SecurityUtils.currentUserId(), id);
        return Result.success();
    }

    @PostMapping("/knowledge-documents/{id}/reparse")
    public Result<Void> reparse(@PathVariable Long id) {
        documentService.reparse(SecurityUtils.currentUserId(), id);
        return Result.success();
    }
}
