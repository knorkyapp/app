// @vitest-environment node
import { repositoryContract } from '../repository.contract'
import { breaksContract } from '../breaks.contract'
import { workingDaysContract } from '../workingDays.contract'
import { createTestSqlRepository } from './testing/testRepository'

repositoryContract('sqlAdapter', createTestSqlRepository)
breaksContract('sqlAdapter', createTestSqlRepository)
workingDaysContract('sqlAdapter', createTestSqlRepository)
