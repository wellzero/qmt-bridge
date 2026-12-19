import { useEffect, useRef } from 'react'
import Plotly from 'plotly.js-dist-min'
import { useThemeValue } from './theme'

interface PlotProps {
  data: any[]
  layout: Record<string, any>
  style?: React.CSSProperties
}

/** 轻量 Plotly React 封装：数据变化时增量 react() 更新；跟随全局主题切换模板。 */
export function Plot({ data, layout, style }: PlotProps) {
  const ref = useRef<HTMLDivElement>(null)
  const theme = useThemeValue()

  useEffect(() => {
    if (ref.current) {
      // 背景透明让 CSS 面板色透出；深色模式套用 plotly_dark 模板（坐标轴/网格/字体色）
      const themed =
        theme === 'dark'
          ? { template: 'plotly_dark', paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)' }
          : { template: 'plotly', paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)' }
      Plotly.react(
        ref.current,
        data,
        { ...themed, ...layout, autosize: true } as any,
        { responsive: true, displaylogo: false },
      )
    }
  }, [data, layout, theme])

  useEffect(() => {
    const el = ref.current
    return () => {
      if (el) Plotly.purge(el)
    }
  }, [])

  return <div ref={ref} style={{ width: '100%', height: 420, ...style }} />
}
