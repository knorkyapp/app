// @vitest-environment node
import { repositoryContract } from '../repository.contract'
import { breaksContract } from '../breaks.contract'
import { workingDaysContract } from '../workingDays.contract'
import { taskFieldsContract } from '../taskFields.contract'
import { agentWorkContract } from '../agentWork.contract'
import { dashboardWidgetsContract } from '../dashboardWidgets.contract'
import { notesContract } from '../notes.contract'
import { createTestSqlRepository } from './testing/testRepository'

repositoryContract('sqlAdapter', createTestSqlRepository)
breaksContract('sqlAdapter', createTestSqlRepository)
workingDaysContract('sqlAdapter', createTestSqlRepository)
taskFieldsContract('sqlAdapter', createTestSqlRepository)
agentWorkContract('sqlAdapter', createTestSqlRepository)
dashboardWidgetsContract('sqlAdapter', createTestSqlRepository)
notesContract('sqlAdapter', createTestSqlRepository)
