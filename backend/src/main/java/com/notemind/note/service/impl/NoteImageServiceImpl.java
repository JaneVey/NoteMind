package com.notemind.note.service.impl;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.framework.storage.StorageService;
import com.notemind.note.entity.NoteImage;
import com.notemind.note.mapper.NoteImageMapper;
import com.notemind.note.service.NoteImageService;
import com.notemind.note.vo.NoteImageVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.List;

/**
 * 笔记图片的资产化管理。
 *
 * <p>图片从「正文里的一个字符串」升级成「用户的一份资产」：有列表、可改名、可删除，
 * 粘贴时按内容指纹去重。提示如下约定：
 * <ul>
 *   <li>文件名在同一用户下唯一，正文用 `![[文件名]]` 引用；</li>
 *   <li>改名不改对象键 —— 名字只影响展示与引用，MinIO 里的对象没有移动的必要；</li>
 *   <li>删除是硬删，引用它的笔记会渲染成「找不到」占位块。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NoteImageServiceImpl implements NoteImageService {

    private static final String FOLDER_PREFIX = "public/note-image/";

    private static final int MAX_NAME_LENGTH = 180;

    private final NoteImageMapper imageMapper;

    private final StorageService storageService;

    @Override
    public List<NoteImageVO> list(Long userId) {
        return imageMapper.selectList(Wrappers.<NoteImage>lambdaQuery()
                        .eq(NoteImage::getUserId, userId)
                        .orderByDesc(NoteImage::getCreatedAt))
                .stream()
                .map(this::toVO)
                .toList();
    }

    @Override
    public NoteImageVO upload(Long userId, MultipartFile file, String name) {
        String hash = sha256(file);
        NoteImage existing = imageMapper.selectOne(Wrappers.<NoteImage>lambdaQuery()
                .eq(NoteImage::getUserId, userId)
                .eq(NoteImage::getContentHash, hash));
        if (existing != null) {
            return toVO(existing);
        }

        String extension = StorageService.objectExtension(file);
        String fileName = uniqueName(userId, withExtension(name, extension));
        String key = FOLDER_PREFIX + userId + "/" + fileName;
        storageService.putImage(file, key);

        NoteImage image = new NoteImage();
        image.setUserId(userId);
        image.setFileName(fileName);
        image.setObjectKey(key);
        image.setContentHash(hash);
        image.setSizeBytes(file.getSize());
        try {
            imageMapper.insert(image);
        } catch (RuntimeException e) {
            // 记录没写进去就把刚上传的对象删掉，避免留下没人认领的文件
            storageService.delete(key);
            throw e;
        }
        return toVO(image);
    }

    @Override
    @Transactional
    public NoteImageVO rename(Long userId, Long id, String name) {
        NoteImage image = requireOwned(userId, id);
        String extension = extensionOf(image.getFileName());
        String target = withExtension(name, extension);
        if (target.equals(image.getFileName())) {
            return toVO(image);
        }
        if (existsName(userId, target)) {
            throw new BusinessException(ErrorCode.NOTE_IMAGE_NAME_EXISTS);
        }

        String oldName = image.getFileName();
        image.setFileName(target);
        imageMapper.updateById(image);
        int updated = imageMapper.renameReferences(userId, oldName, target);
        log.info("图片改名 userId={} {} -> {}，同步更新 {} 篇笔记", userId, oldName, target, updated);
        return toVO(image);
    }

    @Override
    @Transactional
    public void delete(Long userId, Long id) {
        NoteImage image = requireOwned(userId, id);
        imageMapper.deleteById(id);
        storageService.delete(image.getObjectKey());
    }

    @Override
    public long countReferences(Long userId, Long id) {
        return imageMapper.countReferences(userId, requireOwned(userId, id).getFileName());
    }

    private NoteImage requireOwned(Long userId, Long id) {
        NoteImage image = imageMapper.selectOne(Wrappers.<NoteImage>lambdaQuery()
                .eq(NoteImage::getId, id)
                .eq(NoteImage::getUserId, userId));
        if (image == null) {
            throw new BusinessException(ErrorCode.NOTE_IMAGE_NOT_FOUND);
        }
        return image;
    }

    private boolean existsName(Long userId, String fileName) {
        return imageMapper.selectCount(Wrappers.<NoteImage>lambdaQuery()
                .eq(NoteImage::getUserId, userId)
                .eq(NoteImage::getFileName, fileName)) > 0;
    }

    /** 重名时追加 `(2)`、`(3)`…，保证正文里每次引用都能唯一定位 */
    private String uniqueName(Long userId, String fileName) {
        if (!existsName(userId, fileName)) {
            return fileName;
        }
        int dot = fileName.lastIndexOf('.');
        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
        String extension = dot > 0 ? fileName.substring(dot) : "";
        for (int index = 2; index <= 100; index += 1) {
            String candidate = stem + " (" + index + ")" + extension;
            if (!existsName(userId, candidate)) {
                return candidate;
            }
        }
        throw new BusinessException(ErrorCode.SYSTEM_ERROR, "同名图片过多");
    }

    /** 去掉原扩展名后按真实图片类型重新拼接，避免 `a.jpg` 存成 png */
    private String withExtension(String name, String extension) {
        String base = name == null ? "" : name.trim();
        if (base.toLowerCase().endsWith(extension)) {
            base = base.substring(0, base.length() - extension.length());
        }
        base = base.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replace("..", "_").trim();
        if (base.isBlank()) {
            base = "Pasted image " + LocalDateTime.now()
                    .format(DateTimeFormatter.ofPattern("yyyyMMddHHmmss"));
        }
        if (base.length() > MAX_NAME_LENGTH) {
            base = base.substring(0, MAX_NAME_LENGTH);
        }
        return base + extension;
    }

    private String extensionOf(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot >= 0 ? fileName.substring(dot) : "";
    }

    private String sha256(MultipartFile file) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(file.getBytes()));
        } catch (IOException e) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "读取图片失败");
        } catch (NoSuchAlgorithmException e) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "计算图片指纹失败");
        }
    }

    private NoteImageVO toVO(NoteImage image) {
        NoteImageVO vo = new NoteImageVO();
        vo.setId(image.getId());
        vo.setName(image.getFileName());
        vo.setUrl(storageService.publicUrl(image.getObjectKey()));
        vo.setHash(image.getContentHash());
        vo.setSize(image.getSizeBytes());
        vo.setCreatedAt(image.getCreatedAt());
        return vo;
    }
}
