<template>
  <Teleport to="body">
    <div class="trim-dialog-backdrop" @click.self="emit('close')">
      <section class="trim-dialog" role="dialog" aria-modal="true" aria-labelledby="trim-dialog-title">
        <h2 id="trim-dialog-title">清理较早的对话？</h2>
        <p>这会把最早的 <strong>{{ rounds }} 轮</strong>对话从当前会话中删除，腾出上下文空间。</p>
        <p class="trim-dialog-note">
          删除后这些内容不再显示，也不再作为上下文，无法恢复。
          如果想自己挑着删，先取消，再用每条消息工具栏里的「删除」手动选择。
        </p>
        <footer>
          <button class="trim-dialog-cancel" @click="emit('close')">取消</button>
          <button class="trim-dialog-confirm" @click="emit('confirm')">删除</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
defineProps<{
  /** 将要删除的轮数 */
  rounds: number
}>()

const emit = defineEmits<{
  close: []
  confirm: []
}>()
</script>

<style scoped>
.trim-dialog-backdrop {
  position: fixed;
  z-index: 100;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.24);
  padding: 20px;
}

.trim-dialog {
  width: min(100%, 560px);
  border: 1px solid #bcbcbc;
  border-radius: 18px;
  background: #ffffff;
  padding: 28px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.18);
}

.trim-dialog h2 {
  margin: 0;
  color: #202124;
  font-size: 24px;
  font-weight: 700;
}

.trim-dialog p {
  margin: 22px 0 0;
  color: #303030;
  font-size: 16px;
  line-height: 1.7;
}

.trim-dialog-note {
  color: #74747a;
  font-size: 14px;
}

.trim-dialog footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 26px;
}

.trim-dialog-cancel,
.trim-dialog-confirm {
  height: 42px;
  border-radius: 999px;
  padding: 0 20px;
  font-size: 15px;
  font-weight: 500;
}

.trim-dialog-cancel {
  border: 1px solid #dddddd;
  background: #ffffff;
  color: #333333;
}

.trim-dialog-cancel:hover {
  background: #f5f5f5;
}

.trim-dialog-confirm {
  background: #f9073e;
  color: #ffffff;
}

.trim-dialog-confirm:hover {
  background: #dc0034;
}
</style>
