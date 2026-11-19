package com.notemind.knowledge.model;

import java.util.ArrayList;
import java.util.List;

/**
 * 按字符切分文本，块之间保留重叠。
 *
 * <p>切点优先落在换行或句末标点上：从窗口末尾往前最多找 120 个字符，
 * 找到就提前结束，避免把一句话拦腰截断。找不到才用固定长度硬切。
 */
public final class TextChunker {

    public static final int DEFAULT_CHUNK_SIZE = 800;
    public static final int DEFAULT_OVERLAP = 100;

    private static final int BOUNDARY_LOOKBACK = 120;

    private TextChunker() {
    }

    public static List<String> split(String raw) {
        return split(raw, DEFAULT_CHUNK_SIZE, DEFAULT_OVERLAP);
    }

    static List<String> split(String raw, int size, int overlap) {
        if (raw == null) {
            return List.of();
        }
        String text = normalize(raw);
        if (text.isEmpty()) {
            return List.of();
        }
        if (text.length() <= size) {
            return List.of(text);
        }

        List<String> chunks = new ArrayList<>();
        int start = 0;
        while (start < text.length()) {
            int end = Math.min(start + size, text.length());
            if (end < text.length()) {
                int boundary = findBoundary(text, Math.max(start + 1, end - BOUNDARY_LOOKBACK), end);
                if (boundary > start) {
                    end = boundary;
                }
            }
            String chunk = text.substring(start, end).trim();
            if (!chunk.isEmpty()) {
                chunks.add(chunk);
            }
            if (end >= text.length()) {
                break;
            }
            // 至少前进一个字符，避免 overlap 大于窗口时死循环
            start = Math.max(end - overlap, start + 1);
        }
        return chunks;
    }

    private static int findBoundary(String text, int from, int to) {
        for (int i = to - 1; i >= from; i--) {
            char c = text.charAt(i);
            if (c == '\n' || c == '。' || c == '！' || c == '？' || c == '.' || c == '!' || c == '?') {
                return i + 1;
            }
        }
        return to;
    }

    private static String normalize(String raw) {
        return raw.replace("\r\n", "\n")
                .replace("\r", "\n")
                .replaceAll("[ \\t]+\\n", "\n")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();
    }
}
