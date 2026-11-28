/**
 * 组件测试示范（Testing Library）—— 以 ConfirmDialog 为模板。
 *
 * 约定：
 *  - react-i18next 用轻量 mock（本仓 i18n 大量用 t`key` 模板标签调用，
 *    mock 的 t 需同时支持函数与标签模板两种形态）
 *  - framer-motion 的 AnimatePresence 在 jsdom 下可直接渲染
 *  - 断言走可访问性语义（role=dialog / 按钮文本）而非实现细节
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConfirmDialog, InputDialog } from '@/web/components/Dialogs'

// vitest 未开 globals，RTL 的自动清理不会注册 —— 显式清理，
// 否则上一个用例的 AnimatePresence 退出残留会留在 DOM 里
afterEach(cleanup)

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (strings: TemplateStringsArray | string) =>
      Array.isArray(strings) ? strings.join('') : String(strings),
  }),
}))

describe('ConfirmDialog', () => {
  it('open 时渲染 role=dialog，confirm/cancel 回调各自触发', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(
      <ConfirmDialog open title='删除歌单？' onConfirm={onConfirm} onClose={onClose} />
    )

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('删除歌单？')).toBeTruthy()

    // 最后一个按钮是确认（红色），倒数第二个是取消
    const buttons = screen.getAllByRole('button')
    fireEvent.click(buttons[buttons.length - 1])
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)

    onConfirm.mockClear()
    onClose.mockClear()
    fireEvent.click(screen.getAllByRole('button')[screen.getAllByRole('button').length - 2])
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('open=false 不渲染', () => {
    render(<ConfirmDialog open={false} title='x' onConfirm={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('InputDialog', () => {
  it('空值禁提交；输入后 Enter 提交并 trim', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()
    render(
      <InputDialog open title='新建歌单' onSubmit={onSubmit} onClose={onClose} />
    )

    const input = screen.getByRole('dialog').querySelector('input')!
    const buttons = screen.getAllByRole('button')
    const confirm = buttons[buttons.length - 1] as HTMLButtonElement

    // 空值：确认按钮禁用，Enter 不提交
    expect(confirm.disabled).toBe(true)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSubmit).not.toHaveBeenCalled()

    // 输入（含首尾空格）→ Enter 提交 trim 后的值
    fireEvent.change(input, { target: { value: '  我的歌单  ' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledWith('我的歌单')
    expect(onClose).toHaveBeenCalled()
  })

  it('Escape 关闭且不提交', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()
    render(<InputDialog open title='t' onSubmit={onSubmit} onClose={onClose} />)
    const input = screen.getByRole('dialog').querySelector('input')!
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
