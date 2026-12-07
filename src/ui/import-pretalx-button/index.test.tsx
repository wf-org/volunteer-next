import { render, screen } from '@/test-utils';
import userEvent from '@testing-library/user-event';
import ImportPretalxButton from '.';

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({}),
  useLocale: () => 'en'
}));

const team = (id: string, name: string): TeamInfo => ({
  id,
  name,
  eventId: 'e1',
  slug: id,
  description: '',
  contactAddress: ''
});

const openDialog = async (teams: TeamInfo[]) => {
  render(<ImportPretalxButton action="/import" teams={teams} />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'importPretalx' }));
};

describe('ImportPretalxButton', () => {
  it('picks the Workshops team by default', async () => {
    await openDialog([team('t1', 'Bar'), team('t2', 'Workshops'), team('t3', 'Door')]);
    expect(screen.getByRole('combobox')).toHaveTextContent('Workshops');
    expect(screen.getByRole('button', { name: 'importPretalxSubmit' })).toBeEnabled();
  });

  it('picks the only team when there is no Workshops team', async () => {
    await openDialog([team('t1', 'Bar')]);
    expect(screen.getByRole('combobox')).toHaveTextContent('Bar');
  });

  it('picks nothing when there are several teams and no Workshops team', async () => {
    await openDialog([team('t1', 'Bar'), team('t3', 'Door')]);
    expect(screen.getByRole('button', { name: 'importPretalxSubmit' })).toBeDisabled();
  });
});
