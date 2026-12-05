import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ExamQuestion,
  SectionAssessment,
  StudentExamSubmission,
  SubjectExamPackage,
} from '../types/assessment';
import {
  computeSectionStatsFromStudents,
  formatPct,
} from '../utils/calculations';

interface ExamSessionModalProps {
  record: SectionAssessment | null;
  examPackage?: SubjectExamPackage;
  onClose: () => void;
  onSubmitExamResults: (updated: SectionAssessment) => void;
  onGoToUploadQuestionnaire?: () => void;
}

const SAMPLE_FIRST_NAMES_MALE = [
  'Mark', 'Joshua', 'Christian', 'John Paul', 'Angelo', 'Kenneth', 'Ryan',
  'Jerome', 'Kevin', 'Vincent', 'Daniel', 'Adrian', 'Renz', 'Paolo', 'Carlo', 'Neil',
];
const SAMPLE_FIRST_NAMES_FEMALE = [
  'Maria', 'Joy', 'Angelica', 'Princess', 'Christine', 'Kimberly', 'Camille',
  'Nicole', 'Bea', 'Hannah', 'Grace', 'Faith', 'Sophia', 'Clarisse', 'Trisha', 'Mae',
];
const SAMPLE_LAST_NAMES = [
  'Dela Cruz', 'Reyes', 'Santos', 'Bautista', 'Mendoza', 'Garcia', 'Torres',
  'Flores', 'Ramos', 'Aquino', 'Villanueva', 'Castillo', 'Gonzales', 'Navarro',
  'Perez', 'Salazar', 'Ocampo', 'Soriano', 'Pascual', 'Alvarez',
];

function simulateClassTakingQuestions(
  questions: ExamQuestion[],
  count: number
): StudentExamSubmission[] {
  const result: StudentExamSubmission[] = [];
  // Varied student ability ratios so class results span MMC, Developing, and LMC realistically
  const studentAbility = [
    0.96, 0.92, 0.90, 0.88, 0.84, 0.80, 0.78, 0.75, 0.72, 0.70,
    0.68, 0.65, 0.62, 0.60, 0.58, 0.55, 0.52, 0.50, 0.48, 0.45,
    0.42, 0.38, 0.34, 0.28, 0.22, 0.76, 0.68, 0.64, 0.82, 0.54,
  ];
  // Item difficulty weights so Item Analysis naturally reflects MMC (85-100%), Developing (60-84%), LMC (0-59%)
  const itemDifficultyOffset = [0.28, 0.24, 0.08, 0.04, -0.18, -0.14, 0.22, 0.05, -0.15, -0.22];

  for (let i = 0; i < count; i++) {
    const sex: 'Male' | 'Female' = i % 2 === 0 ? 'Male' : 'Female';
    const firstPool = sex === 'Male' ? SAMPLE_FIRST_NAMES_MALE : SAMPLE_FIRST_NAMES_FEMALE;
    const first = firstPool[i % firstPool.length];
    const last = SAMPLE_LAST_NAMES[(i * 3 + 1) % SAMPLE_LAST_NAMES.length];
    const ability = studentAbility[i % studentAbility.length];

    const answers: Record<number, 'A' | 'B' | 'C' | 'D'> = {};
    const itemCorrect: Record<number, boolean> = {};
    let score = 0;

    questions.forEach((q, qIdx) => {
      const offset = itemDifficultyOffset[qIdx % itemDifficultyOffset.length];
      const threshold = Math.max(0.15, Math.min(0.98, ability + offset));
      // Deterministic pseudo-random per student + item
      const seed = ((i + 1) * 37 + (qIdx + 1) * 19) % 100 / 100;
      const isRight = seed < threshold;
      itemCorrect[q.itemNumber] = isRight;
      if (isRight) {
        score += 1;
        answers[q.itemNumber] = q.correctAnswer;
      } else {
        const wrongChoices = (['A', 'B', 'C', 'D'] as const).filter(
          (c) => c !== q.correctAnswer
        );
        answers[q.itemNumber] = wrongChoices[(i + qIdx) % wrongChoices.length];
      }
    });

    result.push({
      id: `sim-stu-${Date.now()}-${i}`,
      studentName: `${last}, ${first}`,
      sex,
      score,
      totalItems: questions.length,
      answers,
      itemCorrect,
      submittedAt: new Date().toISOString(),
    });
  }

  return result;
}

export const ExamSessionModal: React.FC<ExamSessionModalProps> = ({
  record,
  examPackage,
  onClose,
  onSubmitExamResults,
  onGoToUploadQuestionnaire,
}) => {
  const questions = examPackage?.questions ?? [];
  const [studentName, setStudentName] = useState('');
  const [studentSex, setStudentSex] = useState<'Male' | 'Female'>('Male');
  const [answers, setAnswers] = useState<Record<number, 'A' | 'B' | 'C' | 'D'>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [justSubmittedScore, setJustSubmittedScore] = useState<{
    name: string;
    score: number;
    total: number;
    pct: number;
  } | null>(null);

  const existingSubmissions = record?.studentSubmissions ?? [];

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answers[q.itemNumber])).length,
    [questions, answers]
  );

  if (!record) return null;

  const commitSubmissions = (allSubmissions: StudentExamSubmission[]) => {
    const stats = computeSectionStatsFromStudents(allSubmissions, questions.length || 10);
    const updatedRecord: SectionAssessment = {
      ...record,
      examStatus: 'completed',
      totalItems: stats.totalItems,
      actualTakers: stats.actualTakers,
      minScore: stats.minScore,
      maxScore: stats.maxScore,
      average: stats.average,
      median: stats.median,
      stdDeviation: stats.stdDeviation,
      mps: stats.mps,
      proficiency: stats.proficiency,
      studentSubmissions: allSubmissions,
      itemResults: stats.itemResults,
      rawUploaded: undefined,
      sourceFileName: 'SUKOD Online Exam (Auto-Graded)',
      updatedAt: new Date().toISOString(),
    };
    onSubmitExamResults(updatedRecord);
  };

  const handleSubmitSingleExam = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!studentName.trim()) {
      setFormError('Please enter the student’s full name before submitting.');
      return;
    }
    if (answeredCount < questions.length) {
      setFormError(
        `Please answer all ${questions.length} questions (${answeredCount}/${questions.length} answered).`
      );
      return;
    }

    let score = 0;
    const itemCorrect: Record<number, boolean> = {};
    questions.forEach((q) => {
      const isRight = answers[q.itemNumber] === q.correctAnswer;
      itemCorrect[q.itemNumber] = isRight;
      if (isRight) score += 1;
    });

    const newSubmission: StudentExamSubmission = {
      id: `exam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentName: studentName.trim(),
      sex: studentSex,
      score,
      totalItems: questions.length,
      answers: { ...answers },
      itemCorrect,
      submittedAt: new Date().toISOString(),
    };

    const combined = [...existingSubmissions, newSubmission];
    commitSubmissions(combined);
    setJustSubmittedScore({
      name: newSubmission.studentName,
      score,
      total: questions.length,
      pct: questions.length > 0 ? (score / questions.length) * 100 : 0,
    });
    setStudentName('');
    setAnswers({});
  };

  const handleSimulateClassExam = () => {
    if (questions.length === 0) return;
    const simulated = simulateClassTakingQuestions(questions, 30);
    const combined = [...existingSubmissions, ...simulated];
    commitSubmissions(combined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4">
      <div className="bg-white border border-stone-200 rounded-lg w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start sm:items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold">
              Online Examination — {record.subjectHeader} ({record.section})
            </h2>
            <p className="text-[11px] sm:text-xs text-rose-100 mt-0.5">
              Completed exams automatically compute and reveal Actual Takers, Min, Max, Average, Median, Std. Dev., MPS, Male/Female Proficiency Levels, and Item Analysis — no encoding required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close exam window"
            className="p-1.5 text-rose-100 hover:text-white hover:bg-white/10 rounded transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {questions.length === 0 ? (
          <div className="p-6 sm:p-10 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-[#93640C] mx-auto" />
            <h3 className="text-sm font-bold text-stone-900">
              No Test Questionnaire Uploaded Yet for {record.subjectHeader}
            </h3>
            <p className="text-xs text-stone-600 max-w-md mx-auto">
              Upload a Test Questionnaire (local file or Google link) in the TOS &amp; Questionnaires menu to automatically generate exam questions for this subject.
            </p>
            {onGoToUploadQuestionnaire && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToUploadQuestionnaire();
                }}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
              >
                Go to TOS &amp; Questionnaires
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmitSingleExam} className="flex-1 flex flex-col min-h-0">
            <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
              {/* Confirmation Banner After Submitting a Student */}
              {justSubmittedScore && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
                  <div className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      <strong>{justSubmittedScore.name}</strong> scored{' '}
                      <strong className="font-mono">
                        {justSubmittedScore.score}/{justSubmittedScore.total} (
                        {formatPct(justSubmittedScore.pct)})
                      </strong>
                      . Results are now automatically revealed on the Teacher Account, Admin Consolidated Table, and Item Analysis!
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    View Revealed Table
                  </button>
                </div>
              )}

              {/* Student Identity Bar + Full Class Auto-Exam Demo Button */}
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 sm:gap-4 pb-4 border-b border-stone-200">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 flex-1 min-w-0">
                  <div className="sm:col-span-7">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Learner Full Name *
                    </label>
                    <input
                      type="text"
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="e.g., Dela Cruz, Juan"
                      className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Sex (for Male / Female Proficiency Breakdown) *
                    </label>
                    <select
                      value={studentSex}
                      onChange={(e) => setStudentSex(e.target.value as 'Male' | 'Female')}
                      className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSimulateClassExam}
                  className="w-full lg:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/30 rounded-md hover:bg-[#F8E8EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  Auto-Complete Whole Class (30 Learners)
                </button>
              </div>

              {formError && (
                <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Interactive Generated Questions */}
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-stone-600">
                  <span>
                    Progress: <strong className="font-mono text-[#661224]">{answeredCount}</strong> of{' '}
                    <strong className="font-mono">{questions.length}</strong> items answered
                  </span>
                  <span>
                    Recorded takers in {record.section}:{' '}
                    <strong className="font-mono">{existingSubmissions.length}</strong>
                  </span>
                </div>

                {questions.map((q) => (
                  <div
                    key={q.id}
                    className="p-4 border border-stone-200 rounded-md bg-white space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-stone-900 whitespace-pre-line">
                      <span className="font-mono text-[#661224] mr-1.5">
                        {q.itemNumber}.
                      </span>
                      {q.questionText}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-4">
                      {(['A', 'B', 'C', 'D'] as const).map((choice) => {
                        const selected = answers[q.itemNumber] === choice;
                        return (
                          <label
                            key={choice}
                            className={`flex items-start gap-2 px-3 py-2 rounded border text-xs cursor-pointer transition-colors ${
                              selected
                                ? 'bg-[#FDF5F7] border-[#661224] text-[#661224] font-medium'
                                : 'bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`question-${q.itemNumber}`}
                              checked={selected}
                              onChange={() =>
                                setAnswers((prev) => ({
                                  ...prev,
                                  [q.itemNumber]: choice,
                                }))
                              }
                              className="mt-0.5 accent-[#661224]"
                            />
                            <span>
                              <strong className="font-mono mr-1">{choice}.</strong>
                              {q.choices[choice]}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-6 py-3.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-[11px] text-stone-500">
                Scores and Item Analysis update automatically on submission.
              </span>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  Submit &amp; Auto-Reveal
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
