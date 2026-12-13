package com.notemind.note.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.notemind.note.entity.NoteImage;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface NoteImageMapper extends BaseMapper<NoteImage> {

    /**
     * 改名后同步替换各笔记正文里的引用。
     *
     * <p>两种写法都要覆盖：`![[名字]]` 与 `![[名字|宽度]]`。先换带竖线的，
     * 再换收尾的 `]]`，否则前者会被后者的匹配规则吃掉。
     */
    @Update("""
            UPDATE note
               SET content_md = replace(
                        replace(content_md, '![[' || #{oldName} || '|', '![[' || #{newName} || '|'),
                        '![[' || #{oldName} || ']]', '![[' || #{newName} || ']]'),
                   updated_at = NOW()
             WHERE user_id = #{userId}
               AND is_deleted = FALSE
               AND content_md LIKE '%![[' || #{oldName} || '%'
            """)
    int renameReferences(@Param("userId") Long userId,
                         @Param("oldName") String oldName,
                         @Param("newName") String newName);

    /** 有多少篇笔记引用了这张图，删除前给用户看 */
    @Select("""
            SELECT COUNT(*)
              FROM note
             WHERE user_id = #{userId}
               AND is_deleted = FALSE
               AND (content_md LIKE '%![[' || #{name} || ']]%'
                    OR content_md LIKE '%![[' || #{name} || '|%')
            """)
    long countReferences(@Param("userId") Long userId, @Param("name") String name);
}
