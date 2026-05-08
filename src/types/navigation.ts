export type RootStackParamList = {
  LegalConsent: undefined;
  Auth: undefined;
  ProfileSetup: undefined;
  MatchHub: undefined;
  CreateMatch: undefined;
  Profile: undefined;
  RoomBattle: {
    roomId: string;
    roomName: string;
  };
  TournamentBracket: {
    roomId: string;
    roomName: string;
  };
};
