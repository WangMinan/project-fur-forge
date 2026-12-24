import { commissionPii } from '../../server/utils/commission-pii'

// Positional parameters for tests which seed website submissions directly.
export function websiteFields(id: string, phone: string, qq: string, heightCm = 170, weightKgTenths = 600) {
  const fields = commissionPii().protect(id, {
    phoneNumber: phone, qq, heightCm, weightKgTenths, otherContact: null, internalNote: null,
  })
  return [fields.phone_cipher, fields.phone_index, fields.qq_cipher, fields.qq_index, fields.height_cipher, fields.weight_cipher]
}
