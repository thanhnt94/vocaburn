import { cn } from '@/lib/utils'

interface VocaburnLogoProps {
  className?: string
  mode?: 'horizontal' | 'icon'
  height?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  size?: number | string
  iconOnly?: boolean
}

export function VocaburnLogo({
  className,
  mode = 'horizontal',
  height = 'md',
  size,
  iconOnly = false
}: VocaburnLogoProps) {
  const isHorizontal = mode === 'horizontal' && !iconOnly

  const iconSizes = {
    xs: 'w-5 h-5 sm:w-6 sm:h-6',
    sm: 'w-6 h-6 sm:w-7 sm:h-7',
    md: 'w-7 h-7 sm:w-8 sm:h-8',
    lg: 'w-9 h-9 sm:w-11 sm:h-11',
    xl: 'w-12 h-12 sm:w-14 sm:h-14 md:w-16 md:h-16'
  }[height] || 'w-7 h-7 sm:w-8 sm:h-8'

  const textSizes = {
    xs: 'text-sm sm:text-base',
    sm: 'text-base sm:text-lg',
    md: 'text-[17px] sm:text-[19px]',
    lg: 'text-xl sm:text-2xl',
    xl: 'text-2xl sm:text-3xl md:text-4xl'
  }[height] || 'text-[17px] sm:text-[19px]'

  const VectorMark = (
    <img
      src="/favicon.svg?v=3"
      alt="Vocaburn"
      className={cn(
        'aspect-square shrink-0 object-contain transition-transform duration-300 ease-out group-hover:scale-105 active:scale-95',
        iconSizes
      )}
      style={size ? { width: size, height: size } : undefined}
    />
  )

  if (!isHorizontal) {
    return (
      <div className={cn('inline-flex items-center justify-center select-none group cursor-pointer', className)}>
        {VectorMark}
      </div>
    )
  }

  return (
    <div className={cn('inline-flex items-center gap-2 select-none group cursor-pointer', className)}>
      {VectorMark}
      <span
        className={cn(
          'font-extrabold tracking-tight leading-none text-slate-900 dark:text-white',
          textSizes
        )}
      >
        Voca<span className="bg-gradient-to-r from-orange-500 to-rose-500 bg-clip-text text-transparent">burn</span>
      </span>
    </div>
  )
}

export default VocaburnLogo
