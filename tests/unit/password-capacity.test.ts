import { expect, it } from 'vitest'
import { burnPasswordCheck, hashAdminPassword } from '../../server/utils/password'

it('bounds concurrent real and dummy password work and returns capacity', async () => {
  const pending = [burnPasswordCheck('test'), hashAdminPassword('synthetic test password')]
  await expect(burnPasswordCheck('test')).rejects.toMatchObject({ statusCode: 429 })
  await Promise.all(pending)
  await expect(burnPasswordCheck('test')).resolves.toBeUndefined()
})
