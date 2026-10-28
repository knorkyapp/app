// @vitest-environment node
import { repositoryContract } from '../repository.contract'
import { breaksContract } from '../breaks.contract'
import { workingDaysContract } from '../workingDays.contract'
import { taskFieldsContract } from '../taskFields.contract'
import { createTestSqlRepository } from './testing/testRepository'

repositoryContract('sqlAdapter', createTestSqlRepository)
breaksContract('sqlAdapter', createTestSqlRepository)
workingDaysContract('sqlAdapter', createTestSqlRepository)
taskFieldsContract('sqlAdapter', createTestSqlRepository)
