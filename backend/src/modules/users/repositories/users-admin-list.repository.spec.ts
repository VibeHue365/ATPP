import { UsersRepository } from './users.repository';

function createRepository() {
  const limit = jest.fn().mockResolvedValue([]);
  const skip = jest.fn().mockReturnValue({ limit });
  const sort = jest.fn().mockReturnValue({ skip });
  const find = jest.fn().mockReturnValue({ sort });
  const countDocuments = jest.fn().mockResolvedValue(0);
  const repository = new UsersRepository(
    { find, countDocuments } as any,
    {} as any,
  );

  return { repository, find, countDocuments };
}

describe('UsersRepository admin user list', () => {
  it('excludes ADMIN accounts from the default list and pagination total', async () => {
    const { repository, find, countDocuments } = createRepository();

    await repository.listUsersForAdmin({ page: 1, limit: 20 });

    const expectedQuery = {
      deletedAt: null,
      roles: { $nin: ['ADMIN'] },
    };
    expect(find).toHaveBeenCalledWith(expectedQuery);
    expect(countDocuments).toHaveBeenCalledWith(expectedQuery);
  });

  it('keeps ADMIN accounts excluded when filtering by another role', async () => {
    const { repository, find, countDocuments } = createRepository();

    await repository.listUsersForAdmin({
      role: 'CUSTOMER',
      page: 1,
      limit: 20,
    });

    const expectedQuery = {
      deletedAt: null,
      roles: { $in: ['CUSTOMER'], $nin: ['ADMIN'] },
    };
    expect(find).toHaveBeenCalledWith(expectedQuery);
    expect(countDocuments).toHaveBeenCalledWith(expectedQuery);
  });
});
