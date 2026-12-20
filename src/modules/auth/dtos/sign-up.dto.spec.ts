import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SignUpDto } from './sign-up.dto';
import { UpdateProfileDto } from '../../user/dto/update-profile.dto';

const base = {
  full_name: 'Buyer User',
  email: 'buyer@zegify.local',
  password: 'Password123!',
  accepted_terms: true,
};

async function phoneErrors(cls: new () => object, body: object) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto);
  return { dto, errors: errors.filter((error) => error.property === 'phone') };
}

describe('SignUpDto phone', () => {
  it('accepts a sign-up without a phone', async () => {
    const { errors } = await phoneErrors(SignUpDto, base);
    expect(errors).toHaveLength(0);
  });

  it('treats a blank phone as not provided', async () => {
    const { dto, errors } = await phoneErrors(SignUpDto, {
      ...base,
      phone: '  ',
    });
    expect(errors).toHaveLength(0);
    expect((dto as SignUpDto).phone).toBeUndefined();
  });

  it('still validates a phone when one is given', async () => {
    const valid = await phoneErrors(SignUpDto, {
      ...base,
      phone: '+15551234567',
    });
    const invalid = await phoneErrors(SignUpDto, { ...base, phone: 'abc' });
    expect(valid.errors).toHaveLength(0);
    expect(invalid.errors).toHaveLength(1);
  });
});

describe('UpdateProfileDto phone', () => {
  it('allows clearing the phone with null or a blank string', async () => {
    const nulled = await phoneErrors(UpdateProfileDto, { phone: null });
    const blank = await phoneErrors(UpdateProfileDto, { phone: '' });
    expect(nulled.errors).toHaveLength(0);
    expect(blank.errors).toHaveLength(0);
    expect((blank.dto as UpdateProfileDto).phone).toBeNull();
  });
});
