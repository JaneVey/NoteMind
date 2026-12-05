package com.notemind.note.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.notemind.note.entity.Note;
import com.notemind.note.entity.NoteFolder;
import com.notemind.note.mapper.NoteFolderMapper;
import com.notemind.note.mapper.NoteMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class NoteLinkResolverTest {

    private static final Long USER_ID = 1L;
    private static final Long NOTEBOOK_ID = 1L;

    @BeforeAll
    static void initTableInfo() {
        MapperBuilderAssistant assistant =
                new MapperBuilderAssistant(new MybatisConfiguration(), "test");
        TableInfoHelper.initTableInfo(assistant, Note.class);
        TableInfoHelper.initTableInfo(assistant, NoteFolder.class);
    }

    @Test
    @DisplayName("标题、路径与前导 / 分别解析到对应笔记，重名时用路径消歧")
    void resolvesTitlePathAndRootDisambiguation() {
        NoteFolder folder = folder(10L, null, "未命名");
        Note root = note(1L, null, "未命名");
        Note inFolder = note(2L, 10L, "未命名");
        Note other = note(3L, null, "其他");

        NoteFolderMapper folderMapper = mock(NoteFolderMapper.class);
        NoteMapper noteMapper = mock(NoteMapper.class);
        when(folderMapper.selectList(any())).thenReturn(List.of(folder));
        when(noteMapper.selectList(any())).thenReturn(List.of(root, inFolder, other));

        NoteLinkResolver.LinkIndex index =
                new NoteLinkResolver(folderMapper, noteMapper).buildIndex(USER_ID, NOTEBOOK_ID);

        assertThat(index.resolve("未命名", null)).containsExactlyInAnyOrder(1L, 2L);
        assertThat(index.resolve("未命名/未命名", null)).containsExactly(2L);
        assertThat(index.resolve("/未命名", null)).containsExactly(1L);
        assertThat(index.resolve("不存在", null)).isEmpty();
        assertThat(index.resolve("未命名", 1L)).containsExactly(2L);

        assertThat(index.linkText(2L, "未命名", 10L)).isEqualTo("未命名/未命名");
        assertThat(index.linkText(1L, "未命名", null)).isEqualTo("/未命名");
        assertThat(index.linkText(3L, "其他", null)).isEqualTo("其他");
    }

    private NoteFolder folder(Long id, Long parentId, String name) {
        NoteFolder folder = new NoteFolder();
        folder.setId(id);
        folder.setUserId(USER_ID);
        folder.setNotebookId(NOTEBOOK_ID);
        folder.setParentId(parentId);
        folder.setName(name);
        return folder;
    }

    private Note note(Long id, Long folderId, String title) {
        Note note = new Note();
        note.setId(id);
        note.setUserId(USER_ID);
        note.setNotebookId(NOTEBOOK_ID);
        note.setFolderId(folderId);
        note.setTitle(title);
        return note;
    }
}
