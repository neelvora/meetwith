interface IntakeAnswersProps {
  answers?: Array<{ question: string; answer: string }> | null
}

/** The visitor's intake answers on an owner page, under "What they told us". */
export function IntakeAnswers({ answers }: IntakeAnswersProps) {
  if (!answers || answers.length === 0) return null

  return (
    <div className="mt-3 p-3 rounded-lg bg-gray-100 dark:bg-white/5 text-sm" data-testid="intake-answers">
      <p className="text-gray-400 dark:text-gray-500 mb-1">What they told us</p>
      <ul className="space-y-1">
        {answers.map((item, i) => (
          <li key={i} className="text-gray-600 dark:text-gray-400">
            <span className="text-gray-500 dark:text-gray-500">{item.question}</span>{' '}
            <span className="text-gray-900 dark:text-white">{item.answer}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
