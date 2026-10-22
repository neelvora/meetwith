'use client'

import { useState, useEffect } from 'react'
import { Plus, X, Check, Loader2, Trash2, GripVertical, ChevronUp, ChevronDown, ListChecks, ArrowRight } from 'lucide-react'
import { Button, Card, CardContent, Input } from '@/components/ui'

const MAX_OPTIONS = 10
const MAX_QUESTIONS = 10

interface IntakeOption {
  id?: string
  label: string
  event_type_id: string | null
  reason: string | null
}

interface IntakeQuestion {
  id: string
  prompt: string
  sort_index: number
  is_active: boolean
  options: IntakeOption[]
}

interface ServiceChoice {
  id: string
  name: string
  is_active: boolean
}

interface OptionForm {
  label: string
  event_type_id: string
  reason: string
}

const emptyOption = (): OptionForm => ({ label: '', event_type_id: '', reason: '' })

const selectClass = 'w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-300 dark:border-white/10 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent'

export default function IntakeClient() {
  const [questions, setQuestions] = useState<IntakeQuestion[]>([])
  const [services, setServices] = useState<ServiceChoice[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState<IntakeQuestion | null>(null)
  const [saving, setSaving] = useState(false)
  const [notification, setNotification] = useState<{ type: 'success' | 'error', message: string } | null>(null)
  const [formData, setFormData] = useState<{ prompt: string; is_active: boolean; options: OptionForm[] }>({
    prompt: '',
    is_active: true,
    options: [emptyOption(), emptyOption()],
  })

  useEffect(() => {
    Promise.all([fetchQuestions(), fetchServices()]).finally(() => setLoading(false))
  }, [])

  async function fetchQuestions() {
    try {
      const res = await fetch('/api/intake')
      const data = await res.json()
      setQuestions(data.questions || [])
    } catch (error) {
      console.error('Error fetching intake questions:', error)
    }
  }

  async function fetchServices() {
    try {
      const res = await fetch('/api/event-types')
      const data = await res.json()
      setServices((data.eventTypes || []).map((et: ServiceChoice) => ({ id: et.id, name: et.name, is_active: et.is_active })))
    } catch (error) {
      console.error('Error fetching event types:', error)
    }
  }

  function serviceName(id: string | null): string | null {
    if (!id) return null
    return services.find(s => s.id === id)?.name || null
  }

  function openCreateModal() {
    setEditingQuestion(null)
    setFormData({ prompt: '', is_active: true, options: [emptyOption(), emptyOption()] })
    setShowModal(true)
  }

  function openEditModal(question: IntakeQuestion) {
    setEditingQuestion(question)
    setFormData({
      prompt: question.prompt,
      is_active: question.is_active,
      options: question.options.length > 0
        ? question.options.map(o => ({ label: o.label, event_type_id: o.event_type_id || '', reason: o.reason || '' }))
        : [emptyOption()],
    })
    setShowModal(true)
  }

  function updateOption(index: number, changes: Partial<OptionForm>) {
    setFormData(prev => ({
      ...prev,
      options: prev.options.map((o, i) => (i === index ? { ...o, ...changes } : o)),
    }))
  }

  function addOption() {
    setFormData(prev => prev.options.length >= MAX_OPTIONS ? prev : { ...prev, options: [...prev.options, emptyOption()] })
  }

  function removeOption(index: number) {
    setFormData(prev => ({ ...prev, options: prev.options.filter((_, i) => i !== index) }))
  }

  function toPayload(question: { prompt: string; is_active: boolean; options: Array<{ label: string; event_type_id: string | null; reason: string | null }> }) {
    return {
      prompt: question.prompt,
      is_active: question.is_active,
      options: question.options.map(o => ({
        label: o.label,
        event_type_id: o.event_type_id || null,
        reason: o.reason || null,
      })),
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setNotification(null)

    try {
      const url = editingQuestion ? `/api/intake/${editingQuestion.id}` : '/api/intake'
      const res = await fetch(url, {
        method: editingQuestion ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toPayload(formData)),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to save')
      }

      await fetchQuestions()
      setShowModal(false)
      setNotification({ type: 'success', message: editingQuestion ? 'Question updated.' : 'Question added.' })
      setTimeout(() => setNotification(null), 3000)
    } catch (error) {
      setNotification({
        type: 'error',
        message: error instanceof Error ? error.message : 'Failed to save question',
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this question? Answers already stored on bookings stay as they are.')) return

    try {
      const res = await fetch(`/api/intake/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete')

      await fetchQuestions()
      setNotification({ type: 'success', message: 'Question deleted.' })
      setTimeout(() => setNotification(null), 3000)
    } catch {
      setNotification({ type: 'error', message: 'Failed to delete question' })
    }
  }

  async function toggleActive(question: IntakeQuestion) {
    try {
      const res = await fetch(`/api/intake/${question.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toPayload({ ...question, is_active: !question.is_active })),
      })
      if (!res.ok) throw new Error('Failed to update')
      await fetchQuestions()
    } catch {
      setNotification({ type: 'error', message: 'Failed to update question' })
    }
  }

  async function moveQuestion(id: string, direction: 'up' | 'down') {
    const currentIndex = questions.findIndex(q => q.id === id)
    if (currentIndex === -1) return
    if (direction === 'up' && currentIndex === 0) return
    if (direction === 'down' && currentIndex === questions.length - 1) return

    const newIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1
    const newOrder = [...questions]
    const [moved] = newOrder.splice(currentIndex, 1)
    newOrder.splice(newIndex, 0, moved)

    setQuestions(newOrder)

    try {
      const res = await fetch('/api/intake', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: newOrder.map((q, i) => ({ id: q.id, sort_index: i })) }),
      })
      if (!res.ok) {
        await fetchQuestions()
        setNotification({ type: 'error', message: 'Failed to update order' })
      }
    } catch {
      await fetchQuestions()
      setNotification({ type: 'error', message: 'Failed to update order' })
    }
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-violet-400" />
        </div>
      </div>
    )
  }

  const atLimit = questions.length >= MAX_QUESTIONS

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 sm:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-2">Intake</h1>
          <p className="text-gray-600 dark:text-gray-400 text-sm sm:text-base">
            Ask visitors two or three questions and point them to one service. Each answer can suggest a service and say why in one sentence.
          </p>
        </div>
        <Button onClick={openCreateModal} className="w-full sm:w-auto shrink-0 max-lg:min-h-11" disabled={atLimit}>
          <Plus className="w-4 h-4 mr-2" />
          New Question
        </Button>
      </div>

      {/* Notification */}
      {notification && (
        <div className={`mb-6 p-4 rounded-lg ${
          notification.type === 'success'
            ? 'bg-green-500/20 border border-green-500/30 text-green-400'
            : 'bg-red-500/20 border border-red-500/30 text-red-400'
        }`}>
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4" />
            {notification.message}
          </div>
        </div>
      )}

      {/* Question List */}
      <div className="space-y-4">
        {questions.length === 0 ? (
          <Card variant="bordered" className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <div className="w-12 h-12 rounded-full bg-violet-500/10 flex items-center justify-center mb-4">
                <ListChecks className="w-6 h-6 text-violet-400" />
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">No Questions Yet</h3>
              <p className="text-sm text-gray-500 dark:text-gray-500 max-w-xs mb-4">
                Until you add one, visitors see the full list of services.
              </p>
              <Button onClick={openCreateModal}>
                <Plus className="w-4 h-4 mr-2" />
                Add a Question
              </Button>
            </CardContent>
          </Card>
        ) : (
          questions.map((question, index) => (
            <Card key={question.id} variant="glass" className="hover:border-white/20 transition-all" data-testid="intake-question">
              <CardContent className="flex flex-col sm:flex-row sm:items-center gap-4">
                {/* Reorder controls - desktop */}
                <div className="hidden sm:flex flex-col items-center gap-1">
                  <button
                    onClick={() => moveQuestion(question.id, 'up')}
                    disabled={index === 0}
                    className={`p-1 max-lg:p-3.5 max-lg:-m-2.5 rounded transition-colors ${
                      index === 0
                        ? 'text-gray-400 dark:text-gray-600 cursor-not-allowed'
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10'
                    }`}
                    title="Move up"
                  >
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <GripVertical className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <button
                    onClick={() => moveQuestion(question.id, 'down')}
                    disabled={index === questions.length - 1}
                    className={`p-1 max-lg:p-3.5 max-lg:-m-2.5 rounded transition-colors ${
                      index === questions.length - 1
                        ? 'text-gray-400 dark:text-gray-600 cursor-not-allowed'
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10'
                    }`}
                    title="Move down"
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </div>

                {/* Mobile reorder */}
                <div className="sm:hidden flex items-center justify-end gap-2">
                  <button
                    onClick={() => moveQuestion(question.id, 'up')}
                    disabled={index === 0}
                    className={`p-3.5 -my-2 rounded ${index === 0 ? 'text-gray-400 dark:text-gray-600' : 'text-gray-500 dark:text-gray-400'}`}
                  >
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => moveQuestion(question.id, 'down')}
                    disabled={index === questions.length - 1}
                    className={`p-3.5 -my-2 rounded ${index === questions.length - 1 ? 'text-gray-400 dark:text-gray-600' : 'text-gray-500 dark:text-gray-400'}`}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <h3 className="font-semibold text-gray-900 dark:text-white">{question.prompt}</h3>
                    <button
                      onClick={() => toggleActive(question)}
                      className={`relative max-lg:before:absolute max-lg:before:-inset-x-1 max-lg:before:-inset-y-3 text-xs px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                        question.is_active
                          ? 'bg-green-500/20 text-green-400 border border-green-500/30 hover:bg-green-500/30'
                          : 'bg-gray-500/20 text-gray-400 border border-gray-500/30 hover:bg-gray-500/30'
                      }`}
                    >
                      {question.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                  {question.options.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-500">No answers yet. Visitors will not see this question until it has some.</p>
                  ) : (
                    <ul className="space-y-1 text-sm text-gray-600 dark:text-gray-400">
                      {question.options.map((option, i) => (
                        <li key={option.id || i} className="flex flex-wrap items-center gap-1.5">
                          <span>{option.label}</span>
                          <ArrowRight className="w-3 h-3 text-gray-400 dark:text-gray-500" />
                          <span className="text-gray-500 dark:text-gray-500">{serviceName(option.event_type_id) || 'No service'}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-lg:min-h-11 text-gray-500 dark:text-gray-400"
                    onClick={() => openEditModal(question)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-lg:min-h-11 max-lg:min-w-11 text-red-400 hover:bg-red-500/10"
                    onClick={() => handleDelete(question.id)}
                    aria-label="Delete question"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Create New Card */}
      {questions.length > 0 && !atLimit && (
        <Card
          variant="bordered"
          className="mt-6 border-dashed hover:border-violet-500/50 transition-all cursor-pointer"
          onClick={openCreateModal}
        >
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="w-12 h-12 rounded-full bg-violet-500/10 flex items-center justify-center mb-4">
              <Plus className="w-6 h-6 text-violet-400" />
            </div>
            <h3 className="font-semibold text-gray-900 dark:text-white mb-1">Add Another Question</h3>
            <p className="text-sm text-gray-500 dark:text-gray-500 max-w-xs">
              Visitors answer them in this order, one at a time.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-white/10">
              <h2 className="text-xl font-semibold text-gray-900 dark:text-white">
                {editingQuestion ? 'Edit Question' : 'New Question'}
              </h2>
              <button
                onClick={() => setShowModal(false)}
                className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              <Input
                label="Question"
                aria-label="Question"
                value={formData.prompt}
                onChange={(e) => setFormData(prev => ({ ...prev, prompt: e.target.value }))}
                placeholder="The question the visitor sees"
                maxLength={200}
                required
              />

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Answers
                </label>
                <div className="space-y-4">
                  {formData.options.map((option, index) => (
                    <div
                      key={index}
                      className="space-y-4 p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10"
                      data-testid="intake-option"
                    >
                      <div className="flex items-center justify-between">
                        <p className="font-medium text-gray-900 dark:text-white">Answer {index + 1}</p>
                        <button
                          type="button"
                          onClick={() => removeOption(index)}
                          className="text-sm text-red-400 hover:text-red-500"
                        >
                          Remove
                        </button>
                      </div>
                      <Input
                        label="Answer text"
                        aria-label={`Answer ${index + 1} text`}
                        value={option.label}
                        onChange={(e) => updateOption(index, { label: e.target.value })}
                        placeholder="What the visitor taps"
                        maxLength={80}
                        required
                      />
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                          Suggests
                        </label>
                        <select
                          aria-label={`Answer ${index + 1} suggests`}
                          value={option.event_type_id}
                          onChange={(e) => updateOption(index, { event_type_id: e.target.value })}
                          className={selectClass}
                        >
                          <option value="">No service</option>
                          {services.map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.name}{service.is_active ? '' : ' (inactive)'}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Input
                        label="Why this one"
                        aria-label={`Answer ${index + 1} why this one`}
                        value={option.reason}
                        onChange={(e) => updateOption(index, { reason: e.target.value })}
                        placeholder="One sentence the visitor sees with the suggestion"
                        maxLength={200}
                      />
                    </div>
                  ))}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full mt-4"
                  onClick={addOption}
                  disabled={formData.options.length >= MAX_OPTIONS}
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Add an answer
                </Button>
              </div>

              <div className="flex items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10">
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">Active</p>
                  <p className="text-sm text-gray-500 dark:text-gray-500">Ask this question on your booking page</p>
                </div>
                <button
                  type="button"
                  aria-label="Active"
                  aria-pressed={formData.is_active}
                  onClick={() => setFormData(prev => ({ ...prev, is_active: !prev.is_active }))}
                  className={`w-12 h-7 rounded-full transition-all relative ${
                    formData.is_active ? 'bg-violet-500' : 'bg-gray-700'
                  }`}
                >
                  <span
                    className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${
                      formData.is_active ? 'left-6' : 'left-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setShowModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="flex-1" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    editingQuestion ? 'Update Question' : 'Add Question'
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
