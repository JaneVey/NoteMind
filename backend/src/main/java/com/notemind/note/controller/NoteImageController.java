package com.notemind.note.controller;

import com.notemind.common.result.Result;
import com.notemind.framework.security.SecurityUtils;
import com.notemind.note.dto.RenameNoteImageRequest;
import com.notemind.note.service.NoteImageService;
import com.notemind.note.vo.NoteImageVO;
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

/** 笔记图片资产：列表、上传（按内容去重）、改名、删除 */
@RestController
@RequestMapping("/api/note-images")
@RequiredArgsConstructor
public class NoteImageController {

    private final NoteImageService imageService;

    @GetMapping
    public Result<List<NoteImageVO>> list() {
        return Result.success(imageService.list(SecurityUtils.currentUserId()));
    }

    @PostMapping
    public Result<NoteImageVO> upload(@RequestParam("file") MultipartFile file,
                                      @RequestParam(required = false) String name) {
        return Result.success(imageService.upload(SecurityUtils.currentUserId(), file, name));
    }

    @PatchMapping("/{id}")
    public Result<NoteImageVO> rename(@PathVariable Long id,
                                      @Valid @RequestBody RenameNoteImageRequest request) {
        return Result.success(imageService.rename(SecurityUtils.currentUserId(), id, request.getName()));
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        imageService.delete(SecurityUtils.currentUserId(), id);
        return Result.success();
    }

    @GetMapping("/{id}/references")
    public Result<Long> references(@PathVariable Long id) {
        return Result.success(imageService.countReferences(SecurityUtils.currentUserId(), id));
    }
}
