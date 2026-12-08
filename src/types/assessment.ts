export type UserRole = 'super_admin' | 'teacher' | 'student';

export type TermOption = 'Term 1' | 'Term 2' | 'Term 3';

export type ExamStatus = 'pending' | 'completed';

export type Department = 'JHS' | 'SHS';

export type SHSSubjectCategory =
  | 'Core Subject'
  | 'Applied'
  | 'Specialized'
  | 'Academic Elective Clusters'
  | 'TechPro (Technical-Professional) Elective Clusters';

export const SHS_SUBJECT_CATEGORIES: SHSSubjectCategory[] = [
  'Core Subject',
  'Applied',
  'Specialized',
  'Academic Elective Clusters',
  'TechPro (Technical-Professional) Elective Clusters',
];

export const SHS_STRAND_OPTIONS = [
  'HUMSS 1',
  'HUMSS 2',
  'STEM',
  'ABM',
  'GAS',
  'TVL-ICT',
  'TVL-HE',
] as const;

export const JHS_GRADE_LEVELS = ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'] as const;
export const SHS_GRADE_LEVELS = ['Grade 11', 'Grade 12'] as const;
export const ALL_GRADE_LEVELS = [
  'Grade 7',
  'Grade 8',
  'Grade 9',
  'Grade 10',
  'Grade 11',
  'Grade 12',
] as const;

export const JHS_LEARNING_AREAS = [
  'ENGLISH',
  'FILIPINO',
  'MATHEMATICS',
  'SCIENCE',
  'ARAL PAN',
  'MAPEH',
  'ESP',
  'TVE',
] as const;

export const IPCRF_RATING_OPTIONS = [
  'Outstanding',
  'Very Satisfactory',
  'Satisfactory',
  'Unsatisfactory',
  'Poor',
] as const;

export const CIVIL_STATUS_OPTIONS = [
  'Single',
  'Married',
  'Widowed',
  'Separated',
  'Divorced',
] as const;

export interface TeacherProfile {
  name: string;
  age: string;
  sex: string;
  civilStatus: string;
  educationalAttainment: string;
  position: string;
  ipcrfSchoolYear: string; // Editable SY e.g. "SY 2025-2026"
  ipcrfRating: string;     // Outstanding, Very Satisfactory, Satisfactory, Unsatisfactory, Poor
}

export interface ProficiencyCounts {
  male: number;
  female: number;
}

export interface ProficiencyDistribution {
  highlyProficient: ProficiencyCounts; // 100% - 90%
  proficient: ProficiencyCounts;       // 89% - 75%
  nearlyProficient: ProficiencyCounts; // 74% - 50%
  lowProficient: ProficiencyCounts;    // 49% - 25%
  notProficient: ProficiencyCounts;    // 24% - 0%
}

export interface StudentExamSubmission {
  id: string;
  studentLrn?: string;
  studentName: string;
  sex: 'Male' | 'Female';
  score: number;
  totalItems: number;
  answers?: Record<number, 'A' | 'B' | 'C' | 'D'>;
  itemCorrect?: Record<number, boolean>;
  submittedAt?: string;
  attemptNumber?: number;
}

export interface RawUploadedMetrics {
  hpPct?: number;
  pPct?: number;
  npPct?: number;
  lpPct?: number;
  notPPct?: number;
  totalN?: number;
  totalNPct?: number;
  pScore?: number;
  skewness?: number;
  consolidatedOverride?: boolean;
}

export interface ItemPerformanceStat {
  correct: number;
  total: number;
}

export interface SectionAssessment {
  id: string;
  subject: string;       // e.g. "ENGLISH"
  department: Department;
  gradeLevel: string;    // Grade 7-10 for JHS, Grade 11-12 for SHS
  shsCategory?: SHSSubjectCategory;
  subjectHeader: string; // e.g. "ENGLISH - 7"
  term: TermOption;
  schoolYear: string;    // e.g. "SY 2026–2027"
  section: string;       // e.g. "7 ALAS-AS"
  teacherId: string;
  teacherProfile: TeacherProfile;
  examStatus: ExamStatus;
  totalItems: number;
  actualTakers: number;
  minScore: number;
  maxScore: number;
  average: number;
  median: number;
  stdDeviation: number;
  mps: number;
  proficiency: ProficiencyDistribution;
  studentSubmissions?: StudentExamSubmission[];
  itemResults?: Record<number, ItemPerformanceStat>;
  leastLearnedCompetencies?: string;
  sourceFileName?: string;
  updatedAt: string;
  rawUploaded?: RawUploadedMetrics;
}

export interface ComputedProficiencyBand {
  key: keyof ProficiencyDistribution;
  label: string;
  rangeLabel: string;
  male: number;
  female: number;
  totalN: number;
  percentage: number;
}

export interface ComputedSectionMetrics {
  bands: ComputedProficiencyBand[];
  totalMale: number;
  totalFemale: number;
  totalNOfTakers: number;
  percentageOfTotalTakers: number;
  pScore: number;
  skewness: number;
  mps: number;
  hasRawOverrides: boolean;
}

export interface SubjectMetaConfig {
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  term?: TermOption;
  schoolYear?: string;
}

export interface UserAccount {
  id: string;
  name: string;
  role: UserRole;
  title: string;
  department?: Department;
  adviserSection?: string; // e.g. "7 CAPUYAN" if this teacher is also a Class Adviser
  adviserGradeLevel?: string;
  adviserStrand?: string;
  assignedSubjects: string[];
  subjectMeta?: Record<string, SubjectMetaConfig>;
  email?: string;
  passwordHash?: string; // Salted PBKDF2/scrypt hash
  passwordUpdatedAt?: string;
  profile?: TeacherProfile;
}

export interface StudentRecord {
  id: string;
  lrn: string; // 12-digit Learner Reference Number
  fullName: string;
  sex: 'Male' | 'Female';
  department: Department;
  gradeLevel: string;
  strand?: string; // e.g. HUMSS 1, STEM, ABM (SHS)
  section: string;
  adviserId: string;
  email?: string;
  password: string; // Used for Student LRN + Password login
  registeredAt: string;
}

export type AutoVanishUnit = 'days' | 'weeks' | 'months' | 'years';

export interface ExamScheduleConfig {
  id: string;
  sectionAssessmentId: string;
  subjectHeader: string;
  subject: string;
  section: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  term: TermOption;
  startDateTime: string; // datetime-local string e.g. "2026-10-20T08:00"
  endDateTime: string;   // datetime-local string e.g. "2026-10-20T09:00"
  totalTimeLimitMinutes: number; // e.g. 60
  perQuestionTimeLimitMinutes: number; // 0 = Off, e.g. 5
  passingScorePct: number; // e.g. 75
  allowRetake: boolean;
  retakeDateTime?: string;
  randomizeQuestions: boolean; // On / Off — original order preserved for Item Analysis
  assignedStudentLrns: string[];
  isActive: boolean;
  // Auto-vanish expiry for Questionnaire, TOS, and Exam Schedule (Results & Consolidated MPS remain preserved)
  autoVanishEnabled?: boolean;
  autoVanishAmount?: number;
  autoVanishUnit?: AutoVanishUnit;
  autoVanishTime?: string; // 24-hour "HH:mm" e.g. "17:00" for 5:00 P.M.
  autoVanishAt?: string;   // ISO timestamp when schedule, questionnaire, and TOS automatically vanish
}

export interface LockEventRecord {
  timestamp: string;
  reason: string;
  unlockedBy?: string;
  unlockedAt?: string;
}

export interface ExamActivityLog {
  id: string;
  studentLrn: string;
  studentName: string;
  studentSex: 'Male' | 'Female';
  section: string;
  subjectHeader: string;
  subject: string;
  term: TermOption;
  sectionAssessmentId: string;
  loginTime: string;
  startTime: string;
  submitTime?: string;
  durationSeconds: number;
  tabSwitchCount: number;
  warningIssuedAt?: string;
  lockEvents: LockEventRecord[];
  isLocked: boolean;
  timePerQuestionSec: Record<number, number>; // Keyed by permanent original Item #
  savedAnswers?: Record<number, 'A' | 'B' | 'C' | 'D'>;
  savedDisplayOrder?: number[];
  retakeAttemptNumber: number;
  score?: number;
  totalItems?: number;
  percentage?: number;
  passed?: boolean;
  ipAddress: string;
  deviceInfo: string;
  status: 'in_progress' | 'locked' | 'submitted';
}

export interface RetakeRequest {
  id: string;
  studentLrn: string;
  studentName: string;
  section: string;
  subjectHeader: string;
  subject: string;
  term: TermOption;
  sectionAssessmentId: string;
  previousScore: number;
  previousTotal: number;
  previousPct: number;
  requestedAt: string;
  status: 'pending' | 'approved' | 'declined';
  scheduledRetakeDateTime?: string;
  reviewedBy?: string;
  teacherNote?: string;
}

export interface SchoolConsolidatedBandSummary {
  male: number;
  female: number;
  totalN: number;
  pct: number;
}

export interface SchoolConsolidatedSummary {
  totalSections: number;
  completedSections: number;
  pendingSections: number;
  totalTakers: number;
  totalMale: number;
  totalFemale: number;
  totalProficiencyN: number;
  totalProficiencyPct: number;
  avgTakers: number;
  avgMps: number;
  avgPScore: number;
  avgSkewness: number;
  bandTotals: {
    highlyProficient: SchoolConsolidatedBandSummary;
    proficient: SchoolConsolidatedBandSummary;
    nearlyProficient: SchoolConsolidatedBandSummary;
    lowProficient: SchoolConsolidatedBandSummary;
    notProficient: SchoolConsolidatedBandSummary;
  };
}

// ==================== TOS, TEST QUESTIONNAIRE & ITEM ANALYSIS ====================

export interface TOSEntry {
  id: string;
  competencyCode: string;
  competency: string;
  itemNumbers: number[];
  cognitiveLevel?: string;
  pointsPerItem?: number;
}

export interface ExamQuestion {
  id: string;
  itemNumber: number; // Permanent original sequence used for Item Analysis
  originalQuestionNumber?: number; // Permanent alias matching original document item #
  questionText: string;
  choices: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctAnswer: 'A' | 'B' | 'C' | 'D';
  competency?: string;
  competencyCode?: string;
  cognitiveLevel?: string;
  tosMatched?: boolean;
  answerVerified?: boolean;
  uncertainOcr?: boolean;
  rawSourceSnippet?: string;
  verificationStatus?: 'approved' | 'needs_review';
  points?: number;
}

export interface PackageImportMetadata {
  questionnaireSourceMethod?: 'Local Upload' | 'Google Drive' | 'Google Link' | 'Manual' | 'Live Preview';
  tosSourceMethod?: 'Local Upload' | 'Google Drive' | 'Google Link' | 'Manual';
  extractionMode?: 'deterministic' | 'ocr_vision' | 'hybrid';
  approvalStatus?: 'pending_review' | 'approved';
  importedBy?: string;
  importedAt?: string;
  extractedCount?: number;
  tosMatchedCount?: number;
  missingItemCount?: number;
  unverifiedAnswerCount?: number;
  uncertainOcrCount?: number;
  duplicateWarning?: boolean;
  extractionElapsedMs?: number;
  totalPoints?: number;
}

export interface SubjectExamPackage {
  id: string;
  subjectHeader: string;
  subject: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  term: TermOption;
  examTitle?: string;
  examInstructions?: string;
  tosEntries: TOSEntry[];
  tosSourceName?: string;
  questions: ExamQuestion[];
  targetItemCount?: number;
  questionnaireSourceName?: string;
  sourceFingerprint?: string;
  tosSourceFingerprint?: string;
  importMetadata?: PackageImportMetadata;
  updatedAt: string;
}

export type MasteryStatus = 'MMC' | 'Developing' | 'LMC';

export interface ItemAnalysisRow {
  itemNumber: number;
  competencyCode: string;
  competency: string;
  cognitiveLevel: string;
  correctCount: number;
  totalTakers: number;
  masteryPct: number;
  status: MasteryStatus;
  subjectHeader: string;
  subject: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
}

export interface CompetencyAnalysisRow {
  competencyCode: string;
  competency: string;
  cognitiveLevel: string;
  subjectHeader: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  itemNumbers: number[];
  totalCorrect: number;
  totalAttempts: number;
  avgMasteryPct: number;
  status: MasteryStatus;
  mmcItems: number[];
  developingItems: number[];
  lmcItems: number[];
}

export interface PortalBannerConfig {
  url: string;
  sourceType: 'local' | 'google';
  sourceName: string;
  googleUrl?: string;
  altText?: string;
  width?: number;
  height?: number;
  bannerVersion?: string;
  chunkCount?: number;
  updatedAt: string;
}

