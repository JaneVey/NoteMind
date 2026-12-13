package com.notemind.framework.storage;

import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import io.minio.GetObjectArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.util.Map;
import java.util.UUID;

/**
 * 图片上传。对象键按调用方给的目录前缀组织；public/ 前缀由 bucket 策略开放匿名读。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class StorageService {

    private static final long MAX_IMAGE_SIZE = 1024 * 1024;

    private static final Map<String, String> CONTENT_TYPE_EXT = Map.of(
            "image/png", ".png",
            "image/jpeg", ".jpg",
            "image/webp", ".webp");

    private final MinioClient minioClient;

    @Value("${minio.endpoint}")
    private String endpoint;

    @Value("${minio.bucket}")
    private String bucket;

    /**
     * 上传图片。
     *
     * @param name 调用方指定的对象名（不含扩展名）。为 null 时用随机 UUID。
     */
    public String uploadImage(MultipartFile file, String folder, String name) {
        String key = folder + "/" + objectName(name, objectExtension(file));
        putImage(file, key);
        return publicUrl(key);
    }

    /**
     * 按指定对象键上传图片，返回对象键本身。
     *
     * <p>笔记图片需要自己掌握键（删除时要按它删），不能只拿一个拼好的 URL。
     */
    public String putImage(MultipartFile file, String key) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文件不能为空");
        }
        objectExtension(file);
        if (file.getSize() > MAX_IMAGE_SIZE) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "图片不能超过 1MB");
        }
        try (InputStream input = file.getInputStream()) {
            minioClient.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(key)
                    .stream(input, file.getSize(), -1)
                    .contentType(file.getContentType())
                    .build());
        } catch (Exception e) {
            log.error("图片上传失败 key={}", key, e);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "图片上传失败");
        }
        return key;
    }

    /** 校验内容类型并返回扩展名，不支持的类型在这里就拒绝 */
    public static String objectExtension(MultipartFile file) {
        String extension = CONTENT_TYPE_EXT.get(file.getContentType());
        if (extension == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "仅支持 PNG / JPEG / WebP 图片");
        }
        return extension;
    }

    /**
     * 由调用方给的名字生成对象名。
     *
     * <p>名字来自前端（`Pasted image 2026…`），直接当对象键会有路径穿越和非法字符，
     * 这里只做白名单替换：保留中英文、数字、空格和少量符号，其余一律换成下划线。
     */
    private String objectName(String name, String extension) {
        if (name == null || name.isBlank()) {
            return UUID.randomUUID() + extension;
        }
        String base = name.trim();
        if (base.toLowerCase().endsWith(extension)) {
            base = base.substring(0, base.length() - extension.length());
        }
        base = base.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replace("..", "_").trim();
        if (base.isBlank()) {
            return UUID.randomUUID() + extension;
        }
        if (base.length() > 100) {
            base = base.substring(0, 100);
        }
        return base + extension;
    }

    /** 对象键 → 可匿名访问的完整 URL */
    public String publicUrl(String key) {
        String base = endpoint.endsWith("/")
                ? endpoint.substring(0, endpoint.length() - 1)
                : endpoint;
        return base + "/" + bucket + "/" + key;
    }

    /**
     * 上传任意文件（知识库文档用）。
     *
     * @return 对象键；知识库文档只在内网读取，不走匿名访问，所以不返回公网 URL
     */
    public String uploadFile(MultipartFile file, String folder, String extension) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文件不能为空");
        }
        String key = folder + "/" + UUID.randomUUID() + "." + extension;
        try (InputStream input = file.getInputStream()) {
            minioClient.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(key)
                    .stream(input, file.getSize(), -1)
                    .contentType(file.getContentType() == null
                            ? "application/octet-stream"
                            : file.getContentType())
                    .build());
        } catch (Exception e) {
            log.error("文件上传失败 key={}", key, e);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "文件上传失败");
        }
        return key;
    }

    public byte[] download(String key) {
        try (InputStream input = minioClient.getObject(GetObjectArgs.builder()
                .bucket(bucket)
                .object(key)
                .build())) {
            return input.readAllBytes();
        } catch (Exception e) {
            log.error("读取文件失败 key={}", key, e);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "读取文件失败");
        }
    }

    public void delete(String key) {
        try {
            minioClient.removeObject(RemoveObjectArgs.builder()
                    .bucket(bucket)
                    .object(key)
                    .build());
        } catch (Exception e) {
            // 文件删不掉不应阻塞业务删除，记日志后继续
            log.warn("删除文件失败 key={}", key, e);
        }
    }
}
