package com.notemind.note.service;

import com.notemind.note.vo.NoteImageVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface NoteImageService {

    /** 当前用户的全部笔记图片，按上传时间倒序 */
    List<NoteImageVO> list(Long userId);

    /**
     * 上传一张笔记图片。
     *
     * <p>内容相同的图片不会重复存：命中已有指纹时直接返回那条记录，
     * 前端据此把引用指向已有名字。
     *
     * @param name 期望的文件名；为空时按时间戳生成
     */
    NoteImageVO upload(Long userId, MultipartFile file, String name);

    /** 改名，并同步替换各笔记正文里的引用 */
    NoteImageVO rename(Long userId, Long id, String name);

    /** 删除记录与 MinIO 对象；正文里的引用会变成「找不到」 */
    void delete(Long userId, Long id);

    /** 有多少篇笔记引用了这张图 */
    long countReferences(Long userId, Long id);
}
